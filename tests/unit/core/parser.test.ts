import { readFileSync } from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzeEncoding,
  buildInventory,
  countDomainOccurrences,
  defangHost,
  defangUrl,
  detectLineEnding,
  extractLinks,
  extractMetadata,
  detectSections,
  normalizeDate,
  normalizeFullwidth,
  normalizeSource,
  normalizeTitle,
  splitLines,
  validateLinkTarget,
} from '../../../src/core/parser/index.ts';
import { DocumentAnalysisError, ParserError } from '../../../src/core/errors/index.ts';
import { MAX_DOCUMENT_BYTES } from '../../../src/core/constants.ts';
import { CONFIG, fixture, workspacePath } from '../../helpers.ts';

function assertParserCode(code: string, fn: () => unknown): void {
  assert.throws(fn, (error: unknown) => error instanceof ParserError && error.code === code, `expected ${code}`);
}

test('splitLines, detectLineEnding, and normalizeFullwidth handle mixed encodings', () => {
  assert.deepEqual(splitLines('a\r\nb\nc\rd'), ['a', 'b', 'c', 'd']);
  assert.equal(detectLineEnding('single line'), 'NONE');
  assert.equal(detectLineEnding('a\r\nb\r\n'), 'CRLF');
  assert.equal(detectLineEnding('a\nb\n'), 'LF');
  assert.equal(detectLineEnding('a\rb\r'), 'MIXED');
  assert.equal(detectLineEnding('a\r\nb\n'), 'MIXED');
  assert.equal(normalizeFullwidth('６６ＲＹ．ＶＩＰ ｖｉｐ０９'), '66RY.VIP vip09');
  assert.equal(normalizeFullwidth('ＡＺａｚ０９．'), 'AZaz09.');
});

test('analyzeEncoding classifies BOM, NUL, invalid UTF-8, and size limits', () => {
  assertParserCode('EMPTY_FILE', () => analyzeEncoding(new Uint8Array()));
  assertParserCode('FILE_TOO_LARGE', () => analyzeEncoding(new Uint8Array(MAX_DOCUMENT_BYTES + 1)));
  const plain = analyzeEncoding(Buffer.from('a\nb\n', 'utf8'));
  assert.deepEqual(plain, {
    encoding: 'utf-8',
    validUtf8: true,
    hasBom: false,
    hasNullBytes: false,
    lineEnding: 'LF',
    crlfCount: 0,
    loneLfCount: 2,
    trailingNewline: true,
  });
  const withBom = analyzeEncoding(Buffer.from('\ufeffa\r\nb', 'utf8'));
  assert.equal(withBom.hasBom, true);
  assert.equal(withBom.lineEnding, 'CRLF');
  assert.equal(withBom.crlfCount, 1);
  assert.equal(withBom.trailingNewline, false);
  const broken = analyzeEncoding(Uint8Array.from([0xff, 0xfe, 0x00, 0x41]));
  assert.equal(broken.validUtf8, false);
  assert.equal(broken.hasNullBytes, true);
  assert.ok(analyzeEncoding(new Uint8Array(MAX_DOCUMENT_BYTES)) instanceof Object);
});

test('buildInventory computes deterministic sha256 and line counts', () => {
  const bytes = Buffer.from('a\nb\n\n', 'utf8');
  const inventory = buildInventory('tests/fixtures/valid/sample-utf8-lf.md', bytes);
  assert.equal(inventory.path, 'tests/fixtures/valid/sample-utf8-lf.md');
  assert.equal(inventory.bytes, 5);
  assert.equal(inventory.characters, 5);
  assert.equal(inventory.lines, 3);
  assert.equal(inventory.nonEmptyLines, 2);
  assert.equal(inventory.sha256, '3f79bb7b435b05321651daefd374cdc681dc06faa65e374e38337b88ca046dea');
  assert.throws(() => buildInventory('x', new Uint8Array()), DocumentAnalysisError);
});

test('extractLinks and countDomainOccurrences detect fullwidth, ASCII, HTTP, and image links', () => {
  const text = [
    'Visit https://WWW.98RY.VIP/open?x=1 and （ＷＷＷ．６６ＲＹ．ＶＩＰ）',
    '![image](gips0[.]baidu.com/it/u=1)',
    'again 66ry.vip and 66RY.VIP',
  ].join('\n');
  const links = extractLinks(text);
  assert.ok(links.some((l) => l.kind === 'http-url' && l.line === 1 && l.normalized.includes('98RY.VIP')));
  assert.ok(links.some((l) => l.kind === 'fullwidth-domain' && l.normalized === 'WWW.66RY.VIP'));
  assert.ok(links.some((l) => l.kind === 'markdown-image' && l.line === 2));
  assert.ok(links.some((l) => l.kind === 'ascii-domain' && l.normalized === '66RY.VIP' && l.line === 3));
  assert.equal(links.some((l) => l.kind === 'ascii-domain' && l.line === 1), true);
  assert.equal(extractLinks('plain text without links').length, 0);
  const counts = countDomainOccurrences('６６ＲＹ．ＶＩＰ 66RY.VIP www.98ry.vip');
  assert.equal(counts['66RY.VIP'], 2);
  assert.equal(counts['98RY.VIP'], 1);
  assert.deepEqual(countDomainOccurrences('no domains here'), {});
});

test('validateLinkTarget allows http(s) and rejects unsafe or malformed targets', () => {
  assert.equal(validateLinkTarget(' https://www.98ry.vip/open?x=1 '), 'https://www.98ry.vip/open?x=1');
  assert.equal(validateLinkTarget('http://66ry.vip'), 'http://66ry.vip');
  assert.equal(validateLinkTarget('example.com/path'), 'example.com/path');
  assertParserCode('BAD_LINK', () => validateLinkTarget(''));
  assertParserCode('BAD_LINK', () => validateLinkTarget('https://example.com/a b'));
  assertParserCode('BAD_LINK', () => validateLinkTarget('x'.repeat(2049)));
  assertParserCode('UNSAFE_PROTOCOL', () => validateLinkTarget('javascript:alert(1)'));
  assertParserCode('UNSAFE_PROTOCOL', () => validateLinkTarget('data:text/html,<script>'));
  assertParserCode('BAD_LINK', () => validateLinkTarget('mailto:someone@example.com'));
  assertParserCode('BAD_LINK', () => validateLinkTarget('https:example.com'));
  assertParserCode('BAD_LINK', () => validateLinkTarget('https://'));
  assertParserCode('BAD_LINK', () => validateLinkTarget('https://bad host/path'));
});

test('extractMetadata and detectSections recognize legacy document structure', () => {
  const text = [
    '<h1>免费技巧，两期必中，轻松上岸: ＷＷＷ．６６ＪＸ．ＣＣ 点击进入注册即可</h1>',
    '更新时间:2026-09-24 11:09:40 耀鑫ODNQXHR浩安',
    '✅网：全网最有实力平台',
    '✅网：导师一对一带玩',
    '![alt](66ry[.]vip/a.png)',
    'AI Builders Digest 今日热点快报  更新时间:2026-09-24 11:09',
    '原标题：示例标题',
  ].join('\n');
  const metadata = extractMetadata(text);
  assert.equal(metadata.title, '免费技巧，两期必中，轻松上岸: ＷＷＷ．６６ＪＸ．ＣＣ 点击进入注册即可');
  assert.equal(metadata.updateTime, '2026-09-24 11:09:40');
  assert.equal(metadata.updateAuthorToken, '耀鑫ODNQXHR浩安');
  assert.match(metadata.digestHeader ?? '', /AI Builders Digest/);
  assert.equal(metadata.digestEntries, 1);
  assert.equal(metadata.promotionalKeywordEntries, 2);
  assert.equal(metadata.externalImages, 1);
  assert.deepEqual(extractMetadata('no metadata'), {
    title: null,
    updateTime: null,
    updateAuthorToken: null,
    digestHeader: null,
    digestEntries: 0,
    promotionalKeywordEntries: 0,
    externalImages: 0,
  });
  assert.deepEqual(detectSections(text), [
    { name: 'promotional-banner', startLine: 1, endLine: 2 },
    { name: 'keyword-list', startLine: 3, endLine: 5 },
    { name: 'digest-feed', startLine: 6, endLine: 7 },
  ]);
  assert.deepEqual(detectSections('plain line 1\nplain line 2'), [
    { name: 'narrative', startLine: 1, endLine: 2 },
  ]);
});

test('date, host, URL, and title normalizers enforce strict boundaries', () => {
  assert.equal(normalizeDate('更新时间:2026-09-24 11:09:40'), '2026-09-24');
  assertParserCode('INVALID_DATE', () => normalizeDate('no date'));
  assertParserCode('INVALID_DATE', () => normalizeDate('2026-02-30'));
  assertParserCode('INVALID_DATE', () => normalizeDate('2026-13-01'));
  assert.equal(defangHost('６６ＲＹ．ＶＩＰ'), '66ry[.]vip');
  assert.equal(defangHost('https://WWW.98RY.VIP/path?q=1'), '98ry[.]vip');
  assert.equal(defangUrl('https://WWW.98RY.VIP/open?x=1'), '98ry[.]vip/open?x=1');
  assert.equal(defangUrl('66ry.vip'), '66ry[.]vip');
  assertParserCode('INVALID_HOST', () => defangHost('!!!'));
  assertParserCode('INVALID_HOST', () => defangHost('localhost'));
  assert.equal(normalizeTitle(' 免费技巧，两期必中，轻松上岸: ＷＷＷ．６６ＪＸ．ＣＣ 点击进入注册即可 '), '免费技巧，两期必中，轻松上岸');
  assertParserCode('EMPTY_TITLE', () => normalizeTitle('http://66ry.vip 点击进入注册即可'));
  assert.equal(normalizeSource('  ＡＩ　Builders\nDigest  '), 'AI Builders Digest');
});

test('parser fixtures validate encoding and metadata baseline', () => {
  const lf = workspacePath(fixture('valid', 'sample-utf8-lf.md'));
  const crlfBom = workspacePath(fixture('valid', 'sample-utf8-crlf-bom.md'));
  const lfInfo = analyzeEncoding(readFileSync(lf));
  assert.equal(lfInfo.lineEnding, 'LF');
  assert.equal(lfInfo.validUtf8, true);
  const bomInfo = analyzeEncoding(readFileSync(crlfBom));
  assert.equal(bomInfo.hasBom, true);
  assert.equal(bomInfo.lineEnding, 'CRLF');
  assert.equal(extractMetadata(readFileSync(crlfBom, 'utf8')).updateAuthorToken, '耀鑫ODNQXHR浩安');
  assert.equal(CONFIG.baselineAssertions.archiveSha256.length, 64);
});
