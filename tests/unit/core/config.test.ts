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
