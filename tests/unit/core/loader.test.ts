import test from 'node:test';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { loadContentSchema, loadBaseline, loadBytes, loadJsonDocument, loadText, parseJson, toPosixPath, resolveDocumentPath, resolveContainedPath, assertSafeRelativePath } from '../../../src/core/loader/index.ts';
import { LoaderError } from '../../../src/core/errors/index.ts';
import { MAX_DOCUMENT_BYTES } from '../../../src/core/constants.ts';
import { CONFIG, createTempWorkspace, fixture, workspacePath } from '../../helpers.ts';

function assertLoaderError(code: string, fn: () => unknown): void {
  assert.throws(fn, (error: unknown) => error instanceof LoaderError && error.code === code, `expected ${code}`);
}

test('path helpers normalize separators and reject traversal', () => {
  assert.equal(toPosixPath('./a\\b\\c.md'), 'a/b/c.md');
  assert.equal(resolveDocumentPath('content/index.json', workspacePath('.')), workspacePath('content/index.json'));
  assert.equal(resolveDocumentPath(workspacePath('content/index.json')), workspacePath('content/index.json'));
  assertLoaderError('IO_ERROR', () => resolveDocumentPath(''));
  assertLoaderError('IO_ERROR', () => resolveDocumentPath('   '));
  assertLoaderError('PATH_OUT_OF_BOUNDS', () => resolveDocumentPath('a\0b'));
  assertLoaderError('IO_ERROR', () => resolveContainedPath('', workspacePath('.')));
  assertLoaderError('PATH_OUT_OF_BOUNDS', () => resolveContainedPath('a\0b', workspacePath('.')));
  assertLoaderError('PATH_OUT_OF_BOUNDS', () => resolveContainedPath('../outside.md', workspacePath('.')));
  assertLoaderError('PATH_OUT_OF_BOUNDS', () => resolveContainedPath(workspacePath('package.json'), workspacePath('content')));
  assert.equal(resolveContainedPath('content/index.json', workspacePath('.')), workspacePath('content/index.json'));
  assert.equal(resolveContainedPath(workspacePath('content/index.json'), workspacePath('.')), workspacePath('content/index.json'));

  assert.doesNotThrow(() => assertSafeRelativePath('content/announcements/a.md'));
  for (const bad of ['', '  ', '/abs/path.md', '../escape.md', 'a/../b.md', 'a/..', 'C:/abs.md', 'a\0b', 'a\\b.md', 'a//b.md']) {
    assertLoaderError('PATH_OUT_OF_BOUNDS', () => assertSafeRelativePath(bad));
  }
});

test('loadBytes enforces containment, size, and file-type guards', () => {
  const temp = createTempWorkspace();
  try {
    temp.write('small.txt', 'hello');
    temp.write('empty.txt', '');
    const loaded = loadBytes('small.txt', { root: temp.root });
    assert.deepEqual([...loaded.bytes], [...Buffer.from('hello', 'utf8')]);
    assert.equal(loaded.path, resolve(temp.root, 'small.txt'));

    assertLoaderError('FILE_NOT_FOUND', () => loadBytes('missing.txt', { root: temp.root }));
    assertLoaderError('EMPTY_FILE', () => loadBytes('empty.txt', { root: temp.root }));
    assertLoaderError('NOT_A_FILE', () => loadBytes('.', { root: temp.root }));
    assertLoaderError('FILE_TOO_LARGE', () => loadBytes('small.txt', { root: temp.root, maxBytes: 3 }));
    assertLoaderError('IO_ERROR', () => loadBytes('small.txt', { root: temp.root, maxBytes: 0 }));
    assertLoaderError('PATH_OUT_OF_BOUNDS', () => loadBytes('../outside.txt', { root: temp.root }));
  } finally {
    temp.cleanup();
  }
});

test('loadText rejects invalid UTF-8 and parseJson wraps syntax errors', () => {
  const temp = createTempWorkspace();
  try {
    temp.write('invalid-utf8.bin', Uint8Array.from([0xff, 0xfe, 0x80, 0x41]));
    assertLoaderError('INVALID_ENCODING', () => loadText('invalid-utf8.bin', { root: temp.root }));
    assertLoaderError('PARSE_FAILED', () => loadJsonDocument('invalid/malformed.json', 'document', { root: workspacePath('tests/fixtures') }));
    assertLoaderError('SCHEMA_LOAD_FAILED', () => parseJson('', 'SCHEMA_LOAD_FAILED', 'content schema'));
    assertLoaderError('SCHEMA_LOAD_FAILED', () => parseJson('{oops', 'SCHEMA_LOAD_FAILED', 'content schema'));
    assert.deepEqual(parseJson<{ ok: boolean }>('{"ok":true}', 'PARSE_FAILED', 'x'), { ok: true });
  } finally {
    temp.cleanup();
  }
});

test('loadContentSchema and loadBaseline load committed configuration files', () => {
  const schema = loadContentSchema(CONFIG.paths.schema, { root: workspacePath('.') });
  assert.equal(schema.$schema, 'https://json-schema.org/draft/2020-12/schema');
  assert.ok(schema.$defs?.contentIndex);
  const baseline = loadBaseline(CONFIG.paths.baseline, { root: workspacePath('.') });
  assert.equal(baseline.preservation.sha256, CONFIG.baselineAssertions.archiveSha256);
  assertLoaderError('FILE_NOT_FOUND', () => loadContentSchema('config/missing-schema.json', { root: workspacePath('.') }));
});

test('fixture files expose expected valid and invalid inputs', () => {
  assert.equal(loadText(fixture('valid', 'sample-utf8-lf.md'), { root: workspacePath('.') }).includes('66ry[.]vip'), true);
  assertLoaderError('EMPTY_FILE', () => loadBytes(fixture('invalid', 'empty.txt'), { root: workspacePath('.') }));
  assertLoaderError('PARSE_FAILED', () => loadJsonDocument(fixture('invalid', 'malformed.json'), 'document', { root: workspacePath('.') }));
  assert.equal(MAX_DOCUMENT_BYTES, 5 * 1024 * 1024);
});
