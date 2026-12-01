import test from 'node:test';
import assert from 'node:assert/strict';
import { buildContentCatalog, parseFrontMatter, pathToId, serializeCatalog, sha256Text, type FileInspection } from '../../../src/core/indexer/index.ts';
import { LoaderError, RendererError } from '../../../src/core/errors/index.ts';
import { readFileSync } from 'node:fs';
import { fixture, workspacePath } from '../../helpers.ts';

function inspection(overrides: Partial<FileInspection> = {}): FileInspection {
  return {
    path: 'content/announcements/legacy-announcement-20260924.md',
    kind: 'markdown',
    bytes: 100,
    sha256: 'a'.repeat(64),
    id: null,
    title: '示例公告',
    date: '2026-09-24',
    category: 'legacy-announcement',
    diagnostics: [],
    ...overrides,
  };
}

test('parseFrontMatter parses quoted scalars and arrays, tolerating missing delimiters', () => {
  const content = readFileSync(workspacePath(fixture('valid', 'sample-utf8-lf.md')), 'utf8');
  const matter = parseFrontMatter(content);
  assert.equal(matter.id, 'fixture-valid-announcement');
  assert.equal(matter.title, '归一化测试公告');
  assert.equal(matter.defangedLinks, 'true');
  assert.deepEqual(matter.tags, '["archived", "normalized"]');
  assert.deepEqual(parseFrontMatter('# no front matter'), {});
  assert.deepEqual(parseFrontMatter('---\nid: "a"\n---'), { id: 'a' });
});

test('pathToId derives stable kebab-case identifiers', () => {
  assert.equal(pathToId('content/announcements/Legacy_Announcement.md'), 'content-announcements-legacy-announcement');
  assert.equal(pathToId('content/index.json'), 'content-index');
  assert.equal(pathToId('content/announcements/legacy-announcement-20260924.md'), 'content-announcements-legacy-announcement-20260924');
});

test('buildContentCatalog sorts files, counts diagnostics, and rejects unsafe paths', () => {
  const catalog = buildContentCatalog(
    [
      inspection({ path: 'content/announcements/b.md', diagnostics: [{ path: 'content/announcements/b.md', line: 1, code: 'MISSING_METADATA', severity: 'error', message: 'missing' }] }),
      inspection({ path: 'content/announcements/a.md', id: 'custom-id', diagnostics: [{ path: 'content/announcements/a.md', line: 2, code: 'W', severity: 'warning', message: 'warn' }] }),
    ],
    { generatedAt: '2026-10-28T00:00:00Z', contentDir: 'content' },
  );
  assert.equal(catalog.documentType, 'content-catalog');
  assert.equal(catalog.schemaVersion, 1);
  assert.equal(catalog.fileCount, 2);
  assert.equal(catalog.errorCount, 1);
  assert.equal(catalog.warningCount, 1);
  assert.deepEqual(catalog.files.map((f) => f.path), ['content/announcements/a.md', 'content/announcements/b.md']);
  assert.equal(catalog.files[0].id, 'custom-id');
  assert.equal(catalog.files[1].id, pathToId('content/announcements/b.md'));
  assert.throws(() => buildContentCatalog([inspection({ path: '../escape.md' })], { generatedAt: '2026-10-28T00:00:00Z', contentDir: 'content' }), LoaderError);
});

test('serializeCatalog and sha256Text produce deterministic LF output', () => {
  const catalog = buildContentCatalog([inspection()], { generatedAt: '2026-10-28T00:00:00Z', contentDir: 'content' });
  const serialized = serializeCatalog(catalog, 'dist/catalog.json');
  assert.ok(serialized.endsWith('\n'));
  assert.ok(!serialized.includes('\r'));
  const sha = sha256Text(serialized);
  assert.match(sha, /^[0-9a-f]{64}$/);
  assert.equal(sha, sha256Text(serialized));
  assert.throws(() => serializeCatalog({ bad: BigInt(1) } as unknown as typeof catalog, 'dist/catalog.json'), RendererError);
});
