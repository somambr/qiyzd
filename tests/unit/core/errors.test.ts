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

test('subclasses default to stable error codes and carry typed payloads', () => {
  assert.equal(new ParserError('BAD_LINK', 'bad').code, 'BAD_LINK');
  assert.equal(new DocumentAnalysisError('EMPTY_FILE', 'empty').code, 'EMPTY_FILE');
  assert.equal(new RendererError('RENDER_FAILED', 'cr').code, 'RENDER_FAILED');
  const validation = new ValidationError('failed', ['$.date'], { code: 'CONTENT_INVALID' });
  assert.equal(validation.code, 'CONTENT_INVALID');
  assert.deepEqual(validation.errors, ['$.date']);
  assert.equal(new ContentSchemaError('bad schema').code, 'SCHEMA_INVALID');
  assert.equal(new ContentMigrationError('bad migration').code, 'VALIDATION_FAILED');
  assert.equal(new ContentMigrationError('bad archive', { code: 'CHECKSUM_MISMATCH' }).code, 'CHECKSUM_MISMATCH');
  assert.equal(new ConfigError('bad config').code, 'CONFIG_INVALID');
  assert.equal(new ConfigError('missing config', 'CONFIG_LOAD_FAILED').code, 'CONFIG_LOAD_FAILED');
  assert.equal(new PipelineError('blocked').code, 'PIPELINE_BLOCKED');
  assert.equal(new PipelineError('bad index', 'INDEX_FAILED').code, 'INDEX_FAILED');
  assert.equal(new CliUsageError('help').code, 'CLI_HELP');
  assert.equal(new CliUsageError('--unknown').code, 'CLI_USAGE');
});

test('formatError and exitCodeForError map codes to stable CLI output', () => {
  assert.equal(formatError(new ParserError('INVALID_DATE', 'bad date')), '[INVALID_DATE] bad date');
  assert.equal(formatError(new Error('boom')), '[UNEXPECTED] boom');
  assert.equal(formatError('string failure'), '[UNEXPECTED] string failure');
  assert.equal(describeError(new Error('boom')), 'boom');
  assert.equal(describeError(42), '42');
  assert.equal(exitCodeForError(new CliUsageError('help')), EXIT_CODE.OK);
  assert.equal(exitCodeForError(new CliUsageError('bad args')), EXIT_CODE.USAGE);
  assert.equal(exitCodeForError(new LoaderError('IO_ERROR', 'io')), EXIT_CODE.FAILURE);
  assert.equal(exitCodeForError(new Error('unknown')), EXIT_CODE.FAILURE);
});

test('toQiyzdError normalizes unknown values without losing information', () => {
  const original = new ConfigError('invalid');
  assert.equal(toQiyzdError(original), original);
  const wrapped = toQiyzdError('thrown string', 'UNEXPECTED');
  assert.equal(wrapped.code, 'UNEXPECTED');
  assert.equal(wrapped.message, 'thrown string');
  assert.equal(wrapped.cause, 'thrown string');
});
