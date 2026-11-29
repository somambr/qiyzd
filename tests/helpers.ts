/** Shared fixture and temporary-workspace helpers for unit tests. */

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { testConfig } from './test-config.ts';

export const ROOT = resolve(import.meta.dirname, '..');
export const CONFIG = testConfig;
export const VALID_FIXTURES = resolve(ROOT, CONFIG.paths.validFixtures);
export const INVALID_FIXTURES = resolve(ROOT, CONFIG.paths.invalidFixtures);

export function fixture(kind: 'valid' | 'invalid', name: string): string {
  return resolve(kind === 'valid' ? VALID_FIXTURES : INVALID_FIXTURES, name);
}

export function workspacePath(relativePath: string): string {
  return resolve(ROOT, relativePath);
}

export interface TempWorkspace {
  root: string;
  write(relativePath: string, content: string | Uint8Array): string;
  cleanup(): void;
}

/** Create an isolated scratch directory for files that must not be committed. */
export function createTempWorkspace(prefix = 'qiyzd-test-'): TempWorkspace {
  const root = mkdtempSync(join(tmpdir(), prefix));
  return {
    root,
    write(relativePath: string, content: string | Uint8Array): string {
      const target = resolve(root, relativePath);
      writeFileSync(target, content);
      return target;
    },
    cleanup(): void {
      rmSync(root, { recursive: true, force: true });
    },
  };
}
