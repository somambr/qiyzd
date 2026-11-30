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

test('committed announcements match migration baseline and LF UTF-8 contract', () => {
  const artifacts = generateArtifacts({ generatedAt: BASELINE.generatedAt });
  assert.equal(artifacts.files.length, BASELINE.artifactCount);
  assert.deepEqual(verifyArtifacts(artifacts), []);
  const expectedPaths = [
    'content/announcements/legacy-announcement-20260924.md',
    'content/announcements/legacy-keyword-list-20260924.md',
    'content/announcements/legacy-digest-feed-20260924.md',
    'content/index.json',
    'content/migration-map.json',
  ];
  assert.deepEqual(artifacts.files.map((f) => f.path), expectedPaths);
  for (const file of artifacts.files) {
    const committed = readCommitted(file.path);
    assert.equal(committed, file.content, `${file.path} drifted from regenerated baseline`);
    assert.equal(committed.includes('\r'), false);
    assert.equal(committed.charCodeAt(0) === 0xfeff, false);
    assert.equal(createHash('sha256').update(committed, 'utf8').digest('hex'), file.sha256);
    assert.equal(file.content.includes('WWW.98RY.VIP'), false);
  }
});
