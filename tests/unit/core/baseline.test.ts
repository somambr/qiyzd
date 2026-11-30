import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { generateArtifacts, verifyArtifacts } from '../../../src/migrate.ts';
import { parseContentDocument } from '../../../src/content.ts';
import { loadBaseline } from '../../../src/core/loader/index.ts';
import { validateContentDocument } from '../../../src/core/validator/index.ts';
import { CONFIG, workspacePath } from '../../helpers.ts';

const BASELINE = CONFIG.baselineAssertions;

function readCommitted(relativePath: string): string {
  return readFileSync(workspacePath(relativePath), 'utf8');
}

test('committed announcements match migration baseline and LF UTF-8 contract', () => {
  const artifacts = generateArtifacts({ generatedAt: BASELINE.generatedAt });
  assert.equal(artifacts.files.length, BASELINE.artifactCount);
  assert.deepEqual(verifyArtifacts(artifacts), []);
  const expectedPaths = [
    'content/announcements/legacy-announcement-20260924.md',
    'content/announcements/legacy-keyword-list-20260924.md',
    'content/announcements/legacy-digest-feed-20260924.md',
    'content/index.json',
    'content/migration-map.json',
  ];
  assert.deepEqual(artifacts.files.map((f) => f.path), expectedPaths);
  for (const file of artifacts.files) {
    const committed = readCommitted(file.path);
    assert.equal(committed, file.content, `${file.path} drifted from regenerated baseline`);
    assert.equal(committed.includes('\r'), false);
    assert.equal(committed.charCodeAt(0) === 0xfeff, false);
    assert.equal(createHash('sha256').update(committed, 'utf8').digest('hex'), file.sha256);
    assert.equal(file.content.includes('WWW.98RY.VIP'), false);
  }
});

test('announcement front matter and defanged domain index match baseline', () => {
  const announcement = readCommitted('content/announcements/legacy-announcement-20260924.md');
  assert.match(announcement, /^---\nid: "legacy-announcement-20260924"/);
  assert.match(announcement, /title: "免费技巧，两期必中，轻松上岸"/);
  assert.match(announcement, /date: "2026-09-24"/);
  assert.match(announcement, /sourceSha256: "d83e45bad0236322b2685a2a4d5c8547445dfc61ec1fb0efba0a34dade64f3ff"/);
  assert.match(announcement, /encoding: "utf-8"/);
  assert.match(announcement, /lineEnding: "LF"/);
  assert.match(announcement, /defangedLinks: true/);
  assert.match(announcement, /category: "legacy-announcement"/);
  assert.match(announcement, /## 去活化域名索引/);
  assert.ok(announcement.includes('[98ry[.]vip]'));
  assert.ok(announcement.includes('[66jx[.]cc]'));
  assert.ok(announcement.includes('| `66ry[.]vip` | 1 |'));
  assert.ok(announcement.includes('| `gips0[.]baidu.com/it/u=2037376619,304691256&fm=3066` | 20 |'));
});

test('keyword-list and digest-feed announcements preserve expected counts and null links', () => {
  const keywords = readCommitted('content/announcements/legacy-keyword-list-20260924.md');
  assert.match(keywords, /^---\nid: "legacy-keyword-list-20260924"/);
  assert.match(keywords, /keywordCount: 151/);
  assert.match(keywords, /- 去重后条目：151/);
  assert.equal((keywords.match(/^\| .+ \| [A-Z0-9.]+ \| `[^`]+` \| \d+ \|$/gm) ?? []).length, BASELINE.keywordCount);

  const digest = readCommitted('content/announcements/legacy-digest-feed-20260924.md');
  assert.match(digest, /^---\nid: "legacy-digest-feed-20260924"/);
  assert.match(digest, /digestItemCount: 18/);
  assert.match(digest, /unresolvedSourceLinks: 18/);
  assert.match(digest, /\| digest-01 \|/);
  assert.match(digest, /\| digest-18 \|/);
  assert.equal((digest.match(/\| null \|/g) ?? []).length, BASELINE.unresolvedSourceLinks);
});

test('committed index and migration map satisfy schema and baseline summary', () => {
  const indexRaw = readCommitted('content/index.json');
  const mapRaw = readCommitted('content/migration-map.json');
  const index = parseContentDocument(indexRaw);
  const map = parseContentDocument(mapRaw);
  assert.equal(index.documentType, 'content-index');
  assert.equal(map.documentType, 'migration-map');
  assert.equal(validateContentDocument(index).valid, true);
  assert.equal(validateContentDocument(map).valid, true);

  if (index.documentType !== 'content-index' || map.documentType !== 'migration-map') {
    assert.fail('unexpected documentType');
  }
  assert.equal(index.sourceArchive.sha256, BASELINE.archiveSha256);
  assert.equal(index.summary.entryCount, BASELINE.entryCount);
  assert.equal(index.summary.keywordCount, BASELINE.keywordCount);
  assert.equal(index.summary.digestItemCount, BASELINE.digestItemCount);
  assert.equal(index.summary.unresolvedSourceLinks, BASELINE.unresolvedSourceLinks);
  assert.equal(index.summary.normalizedLinkCount, BASELINE.normalizedLinkCount);
  assert.equal(index.entries.length, BASELINE.entryCount);
  assert.equal(map.sectionMappings.length, BASELINE.sectionMappingCount);
  assert.equal(map.mappings.length, BASELINE.entryCount);
  assert.deepEqual(map.verification, {
    archiveUnmodified: true,
    sha256MatchesBaseline: true,
    derivedArtifactsOnly: true,
  });
});

test('committed archive checksum agrees with config/baseline.json', () => {
  const baseline = loadBaseline(CONFIG.paths.baseline, { root: workspacePath('.') });
  assert.equal(baseline.preservation.sha256, BASELINE.archiveSha256);
  const archiveBytes = readFileSync(workspacePath(CONFIG.paths.archive));
  assert.equal(createHash('sha256').update(archiveBytes).digest('hex'), BASELINE.archiveSha256);
});
