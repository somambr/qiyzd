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
