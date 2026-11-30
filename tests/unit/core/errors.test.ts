import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CliUsageError,
  ConfigError,
  ContentMigrationError,
  ContentSchemaError,
  DocumentAnalysisError,
  EXIT_CODE,
  LoaderError,
  ParserError,
  PipelineError,
  QiyzdError,
  RendererError,
  ValidationError,
  describeError,
  exitCodeForError,
  formatError,
  toQiyzdError,
} from '../../../src/core/errors/index.ts';

test('QiyzdError preserves code, details, name, cause, and JSON shape', () => {
  const cause = new Error('disk failure');
  const error = new LoaderError('FILE_NOT_FOUND', 'missing file', {
    cause,
    details: { path: 'content/a.md' },
  });
  assert.equal(error instanceof QiyzdError, true);
  assert.equal(error.name, 'LoaderError');
  assert.equal(error.code, 'FILE_NOT_FOUND');
  assert.equal(error.cause, cause);
  assert.deepEqual(error.toJSON(), {
    name: 'LoaderError',
    code: 'FILE_NOT_FOUND',
    message: 'missing file',
    details: { path: 'content/a.md' },
  });
  assert.deepEqual(new LoaderError('IO_ERROR', 'plain').toJSON().details, null);
  assert.equal(QiyzdError.is(error), true);
  assert.equal(QiyzdError.is({ code: 'IO_ERROR' }), false);
});
