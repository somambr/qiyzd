import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DEFAULT_CONFIG_PATH, DEFAULT_PIPELINE_CONFIG, loadRepoConfig, validatePipelineConfig } from '../../../src/core/config/index.ts';
import { ConfigError } from '../../../src/core/errors/index.ts';
import { fixture, workspacePath } from '../../helpers.ts';

function assertConfigInvalid(fn: () => unknown, pattern?: RegExp): void {
  assert.throws(fn, (error: unknown) => {
    if (!(error instanceof ConfigError) || error.code !== 'CONFIG_INVALID') return false;
    return pattern ? pattern.test(error.message) : true;
  });
}

test('default pipeline config satisfies validation', () => {
  const config = validatePipelineConfig(DEFAULT_PIPELINE_CONFIG);
  assert.equal(config.version, 1);
  assert.equal(config.contentDir, 'content');
  assert.equal(config.outputDir, 'dist');
  assert.equal(config.limits.maxDocumentBytes, 5242880);
});

test('committed and fixture configs load and validate cleanly', () => {
  const committed = loadRepoConfig(DEFAULT_CONFIG_PATH, { root: workspacePath('.') });
  assert.equal(committed.generatedAt, '2026-10-28T00:00:00Z');
  assert.equal(committed.strict, true);
  const fixtureConfig = loadRepoConfig(fixture('valid', 'valid-repo-config.json'), { root: workspacePath('.') });
  assert.deepEqual(fixtureConfig, committed);
});

test('validatePipelineConfig rejects malformed roots, versions, and timestamps', () => {
  assertConfigInvalid(() => validatePipelineConfig(null), /root must be an object/);
  assertConfigInvalid(() => validatePipelineConfig([]), /root must be an object/);
  assertConfigInvalid(() => validatePipelineConfig({ ...DEFAULT_PIPELINE_CONFIG, version: 2 }), /Unsupported configuration version/);
  assertConfigInvalid(() => validatePipelineConfig({ ...DEFAULT_PIPELINE_CONFIG, generatedAt: '2026/10/28' }), /ISO-8601/);
  assertConfigInvalid(() => validatePipelineConfig({ ...DEFAULT_PIPELINE_CONFIG, strict: 'true' }), /strict must be a boolean/);
});

test('validatePipelineConfig rejects path traversal and overlapping directories', () => {
  assertConfigInvalid(() => validatePipelineConfig({ ...DEFAULT_PIPELINE_CONFIG, schemaPath: '../escape.json' }), /Unsafe relative/);
  assertConfigInvalid(() => validatePipelineConfig({ ...DEFAULT_PIPELINE_CONFIG, baselinePath: '' }), /non-empty string/);
  assertConfigInvalid(() => validatePipelineConfig({ ...DEFAULT_PIPELINE_CONFIG, outputDir: 'content/generated' }), /must not overlap/);
  assertConfigInvalid(() => validatePipelineConfig({ ...DEFAULT_PIPELINE_CONFIG, contentDir: 'dist' }), /must not overlap/);
  assertConfigInvalid(() => validatePipelineConfig({ ...DEFAULT_PIPELINE_CONFIG, archivePath: 'a\\b.md' }), /Unsafe relative/);
});

test('validatePipelineConfig validates limits and glob arrays', () => {
  assertConfigInvalid(() => validatePipelineConfig({ ...DEFAULT_PIPELINE_CONFIG, limits: {} }), /limits must be an object/);
  assertConfigInvalid(() => validatePipelineConfig({ ...DEFAULT_PIPELINE_CONFIG, limits: { ...DEFAULT_PIPELINE_CONFIG.limits, maxFiles: 0 } }), /positive integer/);
  assertConfigInvalid(() => validatePipelineConfig({ ...DEFAULT_PIPELINE_CONFIG, limits: { ...DEFAULT_PIPELINE_CONFIG.limits, maxErrors: 1.5 } }), /positive integer/);
  assertConfigInvalid(() => validatePipelineConfig({ ...DEFAULT_PIPELINE_CONFIG, include: [] }), /non-empty array/);
  assertConfigInvalid(() => validatePipelineConfig({ ...DEFAULT_PIPELINE_CONFIG, exclude: [''] }), /invalid pattern/);
});

test('loadRepoConfig surfaces invalid fixture config with CONFIG_INVALID', () => {
  const raw = JSON.parse(readFileSync(fixture('invalid', 'invalid-repo-config.json'), 'utf8'));
  assert.equal(raw.version, 2);
  assert.throws(
    () => loadRepoConfig(fixture('invalid', 'invalid-repo-config.json'), { root: workspacePath('.') }),
    (error: unknown) => error instanceof ConfigError && error.code === 'CONFIG_INVALID',
  );
});
