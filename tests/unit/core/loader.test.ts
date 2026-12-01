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
