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
