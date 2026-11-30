import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { generateArtifacts, verifyArtifacts } from '../../../src/migrate.ts';
import { parseContentDocument } from '../../../src/content.ts';
import { loadBaseline } from '../../../src/core/loader/index.ts';
import { validateContentDocument } from '../../../src/core/validator/index.ts';
import { CONFIG, workspacePath } from '../../helpers.ts';

const BASELINE = CONFIG.baselineAssertions;

function readCommitted(relativePath: string): string {
  return readFileSync(workspacePath(relativePath), 'utf8');
}
