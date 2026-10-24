import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeFile } from '../src/analyzer.ts';
import { runCli } from '../src/cli.ts';
import {
  ContentMigrationError,
  ContentSchemaError,
  defangHost,
  defangUrl,
  loadContentSchema,
  migrateLegacyDocument,
  normalizeDate,
  normalizeTitle,
  parseContentDocument,
  toPosixPath,
  validateContentDocument,
} from '../src/content.ts';
import { generateArtifacts, renderEntryMarkdown, verifyArtifacts } from '../src/migrate.ts';

const ARCHIVE = 'archive/legacy/2026玩家公告：01彩票安卓版版下载-国汇财经.md';
const GENERATED_AT = '2026-10-28T00:00:00Z';
const EXPECTED_SHA = 'd83e45bad0236322b2685a2a4d5c8547445dfc61ec1fb0efba0a34dade64f3ff';

function migrate() {
  return migrateLegacyDocument({ archivePath: ARCHIVE, generatedAt: GENERATED_AT });
}

test('schema file is valid JSON Schema with both document definitions', () => {
  const schema = loadContentSchema();
  assert.equal(schema.$schema, 'https://json-schema.org/draft/2020-12/schema');
  assert.ok(schema.oneOf);
  assert.equal(schema.oneOf.length, 2);
  assert.ok(schema.$defs?.contentIndex);
  assert.ok(schema.$defs?.migrationMap);
});

test('validator rejects malformed documents with precise errors', () => {
  const { index, migrationMap } = migrate();
  assert.equal(validateContentDocument(index).valid, true);
  assert.equal(validateContentDocument(migrationMap).valid, true);

  const badIndex = structuredClone(index);
  badIndex.entries[0].date = '2026/09/24';
  badIndex.entries[0].lineEnding = 'CRLF';
  (badIndex.entries[0] as unknown as Record<string, unknown>).unexpected = true;
  const result = validateContentDocument(badIndex);
  assert.equal(result.valid, false);
  assert.ok(result.errors.some((e) => e.includes('entries[0].date')));
  assert.ok(result.errors.some((e) => e.includes('entries[0].lineEnding')));
  assert.ok(result.errors.some((e) => e.includes('unexpected property')));
});

test('parseContentDocument rejects invalid JSON and schema violations', () => {
  assert.throws(() => parseContentDocument('{bad json'), ContentSchemaError);
  assert.throws(() => parseContentDocument('{"documentType":"unknown"}'), ContentSchemaError);
  const { index } = migrate();
  assert.equal(parseContentDocument(JSON.stringify(index)).documentType, 'content-index');
});

test('normalization helpers handle fullwidth, dates, titles, and defanging', () => {
  assert.equal(normalizeDate('2026-09-24 11:09:40'), '2026-09-24');
  assert.equal(normalizeDate('更新时间:2026-09-242026-09-24 11:09'), '2026-09-24');
  assert.throws(() => normalizeDate('not a date'), ContentMigrationError);
  assert.throws(() => normalizeDate('2026-02-30'), ContentMigrationError);
  assert.equal(defangHost('６６ＲＹ．ＶＩＰ'), '66ry[.]vip');
  assert.equal(defangHost('https://WWW.98RY.VIP/path'), '98ry[.]vip');
  assert.equal(defangUrl('https://WWW.98RY.VIP/open?x=1'), '98ry[.]vip/open?x=1');
  assert.throws(() => defangHost('!!!'), ContentMigrationError);
  assert.equal(
    normalizeTitle(' 免费技巧，两期必中，轻松上岸:  ＷＷＷ．６６ＪＸ．ＣＣ  点击进入注册即可'),
    '免费技巧，两期必中，轻松上岸',
  );
  assert.equal(toPosixPath('a\\b\\c.md'), 'a/b/c.md');
});

test('migration preserves archive checksum and produces normalized entries', () => {
  const { index, migrationMap, entries, archiveReference } = migrate();
  assert.equal(archiveReference.sha256, EXPECTED_SHA);
  assert.equal(archiveReference.lineEnding, 'CRLF');
  assert.equal(archiveReference.bom, false);
  assert.equal(index.documentType, 'content-index');
  assert.equal(index.encoding, 'utf-8');
  assert.equal(index.lineEnding, 'LF');
  assert.equal(index.bom, false);
  assert.equal(index.summary.entryCount, 3);
  assert.equal(index.summary.keywordCount, 151);
  assert.equal(index.summary.digestItemCount, 18);
  assert.equal(index.summary.unresolvedSourceLinks, 18);
  assert.equal(index.summary.normalizedLinkCount, 164);
  assert.equal(entries[0].date, '2026-09-24');
  assert.equal(entries[0].dateSource, 'document-update-time');
  assert.equal(entries[0].normalizedTitle, '免费技巧，两期必中，轻松上岸');
  assert.equal(entries[2].dateSource, 'digest-header');
  assert.equal(migrationMap.sectionMappings.length, 4);
  assert.equal(migrationMap.mappings.length, 3);
  assert.deepEqual(migrationMap.verification, {
    archiveUnmodified: true,
    sha256MatchesBaseline: true,
    derivedArtifactsOnly: true,
  });
  for (const link of index.entries.flatMap((e) => e.links)) {
    assert.equal(link.defanged, true);
    assert.match(link.normalized, /^[a-z0-9-]+(\.[a-z0-9-]+)+\[.\][a-z]{2,}/);
    assert.ok(!link.normalized.includes('http'));
  }
  for (const keyword of index.entries[1].keywords) {
    assert.match(keyword.defanged, /\[\.\]/);
    assert.ok(!/[０-９Ａ-Ｚａ-ｚ．]/.test(keyword.domain));
  }
  assert.equal(index.entries[2].digestItems[0].id, 'digest-01');
  assert.equal(index.entries[2].digestItems[0].sourceUrl, null);
  assert.equal(index.entries[2].digestItems[17].id, 'digest-18');
});

test('migration refuses a modified archive to enforce byte-exact preservation', () => {
  assert.throws(
    () => migrateLegacyDocument({ archivePath: 'config/baseline.json', generatedAt: GENERATED_AT }),
    ContentMigrationError,
  );
});

test('generated artifacts are LF UTF-8, defanged, and pass verification', () => {
  const artifacts = generateArtifacts({ generatedAt: GENERATED_AT });
  assert.equal(artifacts.files.length, 5);
  assert.deepEqual(
    artifacts.files.map((f) => f.path),
    [
      'content/announcements/legacy-announcement-20260924.md',
      'content/announcements/legacy-keyword-list-20260924.md',
      'content/announcements/legacy-digest-feed-20260924.md',
      'content/index.json',
      'content/migration-map.json',
    ],
  );
  assert.deepEqual(verifyArtifacts(artifacts), []);
  for (const file of artifacts.files) {
    assert.ok(!file.content.includes('\r'), `${file.path} must use LF`);
    assert.equal(file.content.charCodeAt(0) === 0xfeff, false);
    assert.equal(
      createHash('sha256').update(file.content, 'utf8').digest('hex'),
      file.sha256,
    );
  }
  const announcement = artifacts.files[0].content;
  assert.match(announcement, /^---\nid: "legacy-announcement-20260924"/);
  assert.ok(!announcement.includes('WWW.98RY.VIP'));
  assert.ok(announcement.includes('[98ry[.]vip]'));
  assert.match(announcement, /date: "2026-09-24"/);
  assert.match(announcement, /encoding: "utf-8"/);
  assert.match(announcement, /lineEnding: "LF"/);
  assert.match(announcement, /defangedLinks: true/);
});

test('renderEntryMarkdown includes front matter and normalized tables', () => {
  const { entries, index } = migrate();
  const source = readFileSync(resolve(ARCHIVE), 'utf8');
  for (const entry of entries) {
    const md = renderEntryMarkdown(entry, source);
    assert.ok(md.startsWith('---\n'));
    assert.ok(md.includes(`sourceSha256: "${index.sourceArchive.sha256}"`));
    assert.ok(!md.includes('\r'));
  }
  assert.ok(renderEntryMarkdown(entries[1], source).includes('| 关键词 | 归一化域名 | 去活化域名 |'));
  assert.ok(renderEntryMarkdown(entries[2], source).includes('| ID | 原标题 | 简介 | 原文链接 |'));
});

test('committed JSON artifacts match regenerated output and schema', () => {
  const artifacts = generateArtifacts({ generatedAt: GENERATED_AT });
  const indexRaw = readFileSync(resolve('content/index.json'), 'utf8');
  const mapRaw = readFileSync(resolve('content/migration-map.json'), 'utf8');
  assert.equal(indexRaw, artifacts.files[3].content);
  assert.equal(mapRaw, artifacts.files[4].content);
  assert.equal(parseContentDocument(indexRaw).documentType, 'content-index');
  assert.equal(parseContentDocument(mapRaw).documentType, 'migration-map');
});

test('legacy analyzer baseline remains compatible with the archive', () => {
  const report = analyzeFile(resolve(ARCHIVE));
  assert.equal(report.inventory.sha256, EXPECTED_SHA);
  assert.equal(report.inventory.encoding.lineEnding, 'CRLF');
  assert.equal(report.metadata.updateTime, '2026-09-24 11:09:40');
  assert.equal(report.metadata.promotionalKeywordEntries, 151);
  assert.equal(report.metadata.digestEntries, 18);
  const cli = runCli([ARCHIVE, '--json']);
  assert.equal(cli.code, 0);
  assert.equal(JSON.parse(cli.stdout).inventory.sha256, EXPECTED_SHA);
});
