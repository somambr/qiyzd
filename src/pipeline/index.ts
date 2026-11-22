/**
 * Deterministic content processing pipeline.
 *
 * Stages (in order):
 *   1. Load and validate repository configuration
 *   2. Discover files under `config.contentDir` using include/exclude globs
 *   3. Load bytes, parse front matter / JSON, and validate every file
 *   4. Block with readable diagnostics if any file is invalid (strict mode)
 *   5. Build a sorted catalog and render deterministic build artifacts
 *
 * The byte-exact legacy archive is never modified by this pipeline.
 */

import { existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { loadRepoConfig, DEFAULT_CONFIG_PATH } from '../core/config/index.ts';
import { EXIT_CODE, PipelineError } from '../core/errors/index.ts';
import {
  assertSafeRelativePath,
  loadBytes,
  loadContentSchema,
  toPosixPath,
  type JsonSchemaRoot,
} from '../core/loader/index.ts';
import { validateContentDocument } from '../core/validator/index.ts';
import {
  buildContentCatalog,
  parseFrontMatter,
  pathToId,
  serializeCatalog,
  sha256Text,
  type FileInspection,
} from '../core/indexer/index.ts';
import { generateArtifacts } from '../migrate.ts';
import { assertLfUtf8NoBom } from '../core/validator/index.ts';
import type {
  ContentCatalog,
  Diagnostic,
  PipelineArtifact,
  PipelineConfig,
  PipelineResult,
} from '../types.ts';

export interface PipelineOptions {
  configPath?: string;
  root?: string;
  config?: PipelineConfig;
  schema?: JsonSchemaRoot;
  /** Emit derived migration artifacts into the build output in addition to the catalog. */
  withDerivedArtifacts?: boolean;
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const ISO_DATE_TIME_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;

/** Translate a simple glob (`**`, `*`, `?`) into an anchored regular expression. */
