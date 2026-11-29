/** Typed reader for the repository test harness configuration. */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

export interface TestConfig {
  schemaVersion: number;
  runner: {
    command: string;
    testMatch: string[];
    timeoutMs: number;
    concurrency: number;
  };
  paths: {
    unitRoot: string;
    fixturesRoot: string;
    validFixtures: string;
    invalidFixtures: string;
    baseline: string;
    schema: string;
    repoConfig: string;
    archive: string;
  };
  baselineAssertions: {
    archiveSha256: string;
    generatedAt: string;
    entryCount: number;
    keywordCount: number;
    digestItemCount: number;
    unresolvedSourceLinks: number;
    normalizedLinkCount: number;
    sectionMappingCount: number;
    artifactCount: number;
  };
  coverage: string[];
}

export function loadTestConfig(path = resolve(import.meta.dirname, '..', 'test.config.json')): TestConfig {
  const parsed = JSON.parse(readFileSync(path, 'utf8')) as TestConfig;
  if (parsed.schemaVersion !== 1) {
    throw new Error(`Unsupported test.config.json schemaVersion: ${parsed.schemaVersion}`);
  }
  return parsed;
}

export const testConfig = loadTestConfig();
