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
