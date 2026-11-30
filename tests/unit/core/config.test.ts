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
