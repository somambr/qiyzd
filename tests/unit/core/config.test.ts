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
