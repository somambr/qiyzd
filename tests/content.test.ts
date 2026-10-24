import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeFile } from '../src/analyzer.ts';
import { runCli } from '../src/cli.ts';
import {
  ContentMigrationError,
  ContentSchemaError,
  defangHost,
  defangUrl,
  loadContentSchema,
  migrateLegacyDocument,
  normalizeDate,
  normalizeTitle,
  parseContentDocument,
  toPosixPath,
  validateContentDocument,
} from '../src/content.ts';
import { generateArtifacts, renderEntryMarkdown, verifyArtifacts } from '../src/migrate.ts';

const ARCHIVE = 'archive/legacy/2026玩家公告：01彩票安卓版版下载-国汇财经.md';
const GENERATED_AT = '2026-10-28T00:00:00Z';
const EXPECTED_SHA = 'd83e45bad0236322b2685a2a4d5c8547445dfc61ec1fb0efba0a34dade64f3ff';

function migrate() {
  return migrateLegacyDocument({ archivePath: ARCHIVE, generatedAt: GENERATED_AT });
}

test('schema file is valid JSON Schema with both document definitions', () => {
  const schema = loadContentSchema();
  assert.equal(schema.$schema, 'https://json-schema.org/draft/2020-12/schema');
  assert.ok(schema.oneOf);
  assert.equal(schema.oneOf.length, 2);
  assert.ok(schema.$defs?.contentIndex);
  assert.ok(schema.$defs?.migrationMap);
});
