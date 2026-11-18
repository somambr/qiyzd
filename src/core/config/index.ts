/**
 * Configuration boundary: loads and validates `config/repo.config.json`.
 * All path fields are workspace-relative POSIX paths and are checked for
 * traversal before any other pipeline stage consumes them.
 */

import { DEFAULT_ARCHIVE_PATH, DEFAULT_BASELINE_PATH, DEFAULT_GENERATED_AT, DEFAULT_SCHEMA_PATH } from '../constants.ts';
import { ConfigError } from '../errors/index.ts';
import { assertSafeRelativePath, loadJsonDocument, toPosixPath } from '../loader/index.ts';
import type { PipelineConfig } from '../../types.ts';

export const DEFAULT_CONFIG_PATH = 'config/repo.config.json';

export const DEFAULT_PIPELINE_CONFIG: PipelineConfig = {
  version: 1,
  schemaPath: DEFAULT_SCHEMA_PATH,
  baselinePath: DEFAULT_BASELINE_PATH,
  archivePath: DEFAULT_ARCHIVE_PATH,
  contentDir: 'content',
  outputDir: 'dist',
  include: ['**/*.md', '**/*.json'],
  exclude: ['index.json', 'migration-map.json'],
  generatedAt: DEFAULT_GENERATED_AT,
  strict: true,
  limits: {
    maxDocumentBytes: 5 * 1024 * 1024,
    maxFiles: 1000,
    maxErrors: 50,
  },
};

const ISO_DATE_TIME_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function assertSafeField(raw: unknown, field: keyof PipelineConfig): string {
  if (typeof raw !== 'string' || raw.trim().length === 0) {
    throw new ConfigError(`config.${field} must be a non-empty string`);
  }
  assertSafeRelativePath(raw, `config.${field}`);
  return toPosixPath(raw);
}

function assertPositiveInteger(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value <= 0) {
    throw new ConfigError(`${label} must be a positive integer`);
  }
  return value;
}

function assertStringArray(value: unknown, label: string): string[] {
  if (!Array.isArray(value) || value.length === 0) {
    throw new ConfigError(`${label} must be a non-empty array of strings`);
  }
  for (const item of value) {
    if (typeof item !== 'string' || item.trim().length === 0 || item.includes('\0')) {
      throw new ConfigError(`${label} contains an invalid pattern`);
    }
  }
  return [...value];
}

/** Validate an untrusted configuration object and return a normalized copy. */
export function validatePipelineConfig(raw: unknown): PipelineConfig {
  if (!isObject(raw)) {
    throw new ConfigError('Configuration root must be an object');
  }
  if (raw.version !== 1) {
    throw new ConfigError(`Unsupported configuration version: ${String(raw.version)} (expected 1)`);
  }
  const generatedAt = raw.generatedAt;
  if (typeof generatedAt !== 'string' || !ISO_DATE_TIME_RE.test(generatedAt)) {
    throw new ConfigError('config.generatedAt must be an ISO-8601 UTC timestamp (YYYY-MM-DDTHH:MM:SSZ)');
  }
  const strict = raw.strict;
  if (typeof strict !== 'boolean') {
    throw new ConfigError('config.strict must be a boolean');
  }
  if (!isObject(raw.limits)) {
    throw new ConfigError('config.limits must be an object');
  }
  const limits = {
    maxDocumentBytes: assertPositiveInteger(raw.limits.maxDocumentBytes, 'config.limits.maxDocumentBytes'),
    maxFiles: assertPositiveInteger(raw.limits.maxFiles, 'config.limits.maxFiles'),
    maxErrors: assertPositiveInteger(raw.limits.maxErrors, 'config.limits.maxErrors'),
  };
  const contentDir = assertSafeField(raw.contentDir, 'contentDir');
  const outputDir = assertSafeField(raw.outputDir, 'outputDir');
  if (contentDir === outputDir || outputDir.startsWith(`${contentDir}/`)) {
    throw new ConfigError('config.outputDir must not overlap config.contentDir');
  }
  return {
    version: 1,
    schemaPath: assertSafeField(raw.schemaPath, 'schemaPath'),
    baselinePath: assertSafeField(raw.baselinePath, 'baselinePath'),
    archivePath: assertSafeField(raw.archivePath, 'archivePath'),
    contentDir,
    outputDir,
    include: assertStringArray(raw.include, 'config.include'),
    exclude: assertStringArray(raw.exclude, 'config.exclude'),
    generatedAt,
    strict,
    limits,
  };
}

/** Load `config/repo.config.json` (or a custom path) from the workspace root. */
export function loadRepoConfig(
  path = DEFAULT_CONFIG_PATH,
  options: { root?: string } = {},
): PipelineConfig {
  const raw = loadJsonDocument<unknown>(path, 'repo config', {
    root: options.root,
    maxBytes: DEFAULT_PIPELINE_CONFIG.limits.maxDocumentBytes,
  });
  return validatePipelineConfig(raw);
}
