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
export function globToRegExp(glob: string): RegExp {
  const posix = toPosixPath(glob);
  let pattern = '^';
  for (let i = 0; i < posix.length; i += 1) {
    const ch = posix[i];
    if (ch === '*') {
      if (posix[i + 1] === '*') {
        i += 1;
        pattern += '.*';
        if (posix[i + 1] === '/') {
          i += 1;
          pattern += '(?:.*/)?';
        }
      } else {
        pattern += '[^/]*';
      }
    } else if (ch === '?') {
      pattern += '[^/]';
    } else {
      pattern += ch.replace(/[.+^${}()|[\]\\]/g, '\\$&');
    }
  }
  return new RegExp(`${pattern}$`);
}

export function isSelected(
  relativePath: string,
  include: string[],
  exclude: string[],
): boolean {
  const posix = toPosixPath(relativePath);
  const included = include.some((pattern) => globToRegExp(pattern).test(posix));
  if (!included) return false;
  return !exclude.some((pattern) => globToRegExp(pattern).test(posix));
}

/** Recursively collect regular files under `dir`, returning sorted POSIX relative paths. */
export function discoverFiles(dir: string, root = process.cwd()): string[] {
  const target = resolve(root, dir);
  if (!existsSync(target)) {
    throw new PipelineError(`Content directory does not exist: ${dir}`, 'PIPELINE_BLOCKED');
  }
  if (!statSync(target).isDirectory()) {
    throw new PipelineError(`Content path is not a directory: ${dir}`, 'PIPELINE_BLOCKED');
  }
  const found: string[] = [];
  const walk = (current: string) => {
    for (const entry of readdirSync(current, { withFileTypes: true }).sort((a, b) =>
      a.name.localeCompare(b.name, 'en'),
    )) {
      const full = join(current, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.isFile()) {
        found.push(toPosixPath(relative(root, full)));
      }
    }
  };
  walk(target);
  return found.sort((a, b) => a.localeCompare(b, 'en'));
}

function diagnostic(
  path: string,
  code: string,
  message: string,
  severity: 'error' | 'warning' = 'error',
  line = 1,
): Diagnostic {
  return { path, line, code, severity, message };
}

function inspectMarkdown(
  path: string,
  content: string,
  bytes: number,
  sha256: string,
): FileInspection {
  const diagnostics: Diagnostic[] = [];
  if (content.includes('\r') || content.charCodeAt(0) === 0xfeff) {
    diagnostics.push(diagnostic(path, 'ENCODING_INVALID', 'Markdown must be LF UTF-8 without BOM'));
  }
  if (content.includes('\0')) {
    diagnostics.push(diagnostic(path, 'ENCODING_INVALID', 'Markdown contains NUL bytes'));
  }
  const frontMatter = parseFrontMatter(content);
  const id = frontMatter.id ?? null;
  const title = frontMatter.title ?? null;
  const date = frontMatter.date ?? null;
  const category = frontMatter.category ?? null;

  if (!id || !/^[a-z0-9][a-z0-9-]*$/.test(id)) {
    diagnostics.push(diagnostic(path, 'MISSING_METADATA', 'Front matter "id" must be a kebab-case identifier'));
  }
  if (!title || title.trim().length === 0) {
    diagnostics.push(diagnostic(path, 'MISSING_METADATA', 'Front matter "title" must not be empty'));
  }
  if (!date || !ISO_DATE_RE.test(date) || Number.isNaN(Date.parse(`${date}T00:00:00Z`))) {
    diagnostics.push(diagnostic(path, 'INVALID_DATE', `Front matter "date" must be a valid ISO date, got ${JSON.stringify(date)}`));
  }
  if (frontMatter.encoding !== undefined && frontMatter.encoding !== 'utf-8') {
    diagnostics.push(diagnostic(path, 'INVALID_ENCODING', `Unsupported front matter encoding: ${frontMatter.encoding}`));
  }
  if (frontMatter.lineEnding !== undefined && frontMatter.lineEnding !== 'LF') {
    diagnostics.push(diagnostic(path, 'INVALID_ENCODING', `Front matter lineEnding must be LF: ${frontMatter.lineEnding}`));
  }
  if (frontMatter.defangedLinks !== undefined && frontMatter.defangedLinks !== 'true') {
    diagnostics.push(diagnostic(path, 'UNSAFE_PROTOCOL', 'Front matter defangedLinks must be true'));
  }
  const body = content.replace(/^---\n[\s\S]*?\n---\n?/, '');
  const rawLinks = body.match(/https?:\/\/[^\s<>()\[\]]+/gi) ?? [];
  if (rawLinks.length > 0) {
    diagnostics.push(
      diagnostic(path, 'UNSAFE_PROTOCOL', `Found ${rawLinks.length} active HTTP(S) link(s); content must be defanged`),
    );
  }
  return { path, kind: 'markdown', bytes, sha256, id, title, date, category, diagnostics };
}

function inspectJson(
  path: string,
  content: string,
  bytes: number,
  sha256: string,
  schema: JsonSchemaRoot,
): FileInspection {
  const diagnostics: Diagnostic[] = [];
  if (content.includes('\r') || content.charCodeAt(0) === 0xfeff) {
    diagnostics.push(diagnostic(path, 'ENCODING_INVALID', 'JSON must be LF UTF-8 without BOM'));
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch (error) {
    diagnostics.push(
      diagnostic(path, 'PARSE_FAILED', `Invalid JSON: ${error instanceof Error ? error.message : String(error)}`),
    );
    return { path, kind: 'json', bytes, sha256, id: pathToId(path), title: null, date: null, category: null, diagnostics };
  }
  if (
    parsed !== null &&
    typeof parsed === 'object' &&
    !Array.isArray(parsed) &&
    (parsed as Record<string, unknown>).documentType === 'content-catalog'
  ) {
    diagnostics.push(diagnostic(path, 'SCHEMA_INVALID', 'content-catalog is a generated artifact, not source content'));
    return { path, kind: 'json', bytes, sha256, id: pathToId(path), title: null, date: null, category: null, diagnostics };
  }
  const result = validateContentDocument(parsed, schema);
  for (const message of result.errors) {
    diagnostics.push(diagnostic(path, 'SCHEMA_INVALID', message));
  }
  return {
    path,
    kind: 'json',
    bytes,
    sha256,
    id: pathToId(path),
    title: null,
    date: null,
    category: null,
    diagnostics,
  };
}

/** Run the full deterministic pipeline and return a structured result. */
export function runPipeline(options: PipelineOptions = {}): PipelineResult {
  const root = options.root ? resolve(options.root) : process.cwd();
  const config = options.config ?? loadRepoConfig(options.configPath ?? DEFAULT_CONFIG_PATH, { root });
  const schema = options.schema ?? loadContentSchema(config.schemaPath, { root });
  assertSafeRelativePath(config.contentDir, 'config.contentDir');
  assertSafeRelativePath(config.outputDir, 'config.outputDir');

  const catalogPath = `${config.outputDir}/catalog.json`;
  const allFiles = discoverFiles(config.contentDir, root);
  if (allFiles.length > config.limits.maxFiles) {
    throw new PipelineError(
      `Content directory contains ${allFiles.length} files, exceeding limit ${config.limits.maxFiles}`,
      'PIPELINE_BLOCKED',
    );
  }
  const selected = allFiles.filter((file) => isSelected(file, config.include, config.exclude));
  const diagnostics: Diagnostic[] = [];
  const inspections: FileInspection[] = [];

  for (const filePath of selected) {
    const loaded = loadBytes(filePath, { root, maxBytes: config.limits.maxDocumentBytes });
    const content = new TextDecoder('utf-8', { fatal: true }).decode(loaded.bytes);
    const sha256 = sha256Text(content);
    const inspection =
      filePath.endsWith('.md')
        ? inspectMarkdown(filePath, content, loaded.bytes.length, sha256)
        : inspectJson(filePath, content, loaded.bytes.length, sha256, schema);
    inspections.push(inspection);
    diagnostics.push(...inspection.diagnostics);
  }

  const catalog: ContentCatalog = buildContentCatalog(inspections, {
    generatedAt: config.generatedAt,
    contentDir: config.contentDir,
  });
  const artifacts: PipelineArtifact[] = [];
  const catalogContent = serializeCatalog(catalog, catalogPath);
  assertLfUtf8NoBom(catalogContent, catalogPath);
  artifacts.push({ path: catalogPath, content: catalogContent, sha256: sha256Text(catalogContent) });

  if (options.withDerivedArtifacts) {
    const derived = generateArtifacts({
      archivePath: config.archivePath,
      generatedAt: config.generatedAt,
    });
    for (const file of derived.files) {
      const target = `${config.outputDir}/${file.path}`;
      assertLfUtf8NoBom(file.content, target);
      artifacts.push({ path: target, content: file.content, sha256: file.sha256 });
    }
  }

  const errorDiagnostics = diagnostics.filter((d) => d.severity === 'error');
  const blocked = errorDiagnostics.length > 0 || (config.strict && diagnostics.length > 0);
  return {
    ok: !blocked,
    code: blocked ? EXIT_CODE.FAILURE : EXIT_CODE.OK,
    generatedAt: config.generatedAt,
    diagnostics,
    catalog,
    artifacts,
  };
}

/** Format diagnostics into a stable, human-readable block for CLI output. */
export function formatDiagnostics(diagnostics: Diagnostic[], maxErrors = 50): string {
  const errors = diagnostics.filter((d) => d.severity === 'error');
  const warnings = diagnostics.filter((d) => d.severity === 'warning');
  const lines = [
    `Diagnostics: ${errors.length} error(s), ${warnings.length} warning(s)`,
    ...errors.slice(0, maxErrors).map((d) => `  [error] [${d.code}] ${d.path}:${d.line} ${d.message}`),
    ...warnings.slice(0, maxErrors).map((d) => `  [warning] [${d.code}] ${d.path}:${d.line} ${d.message}`),
  ];
  if (errors.length > maxErrors || warnings.length > maxErrors) {
    lines.push('  ... additional diagnostics truncated');
  }
  return lines.join('\n');
}

/** Write pipeline artifacts into `config.outputDir` only after successful validation. */
export function writePipelineArtifacts(
  result: PipelineResult,
  options: { root?: string; config?: PipelineConfig } = {},
): string[] {
  const root = options.root ? resolve(options.root) : process.cwd();
  const config = options.config ?? loadRepoConfig(DEFAULT_CONFIG_PATH, { root });
  if (!result.ok) {
    throw new PipelineError('Refusing to write build output for a blocked pipeline', 'PIPELINE_BLOCKED');
  }
  const written: string[] = [];
  for (const artifact of result.artifacts) {
    assertSafeRelativePath(artifact.path, 'artifact path');
    if (!artifact.path.startsWith(`${config.outputDir}/`)) {
      throw new PipelineError(`Artifact escapes configured output directory: ${artifact.path}`, 'PIPELINE_BLOCKED');
    }
    const target = resolve(root, artifact.path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, artifact.content, { encoding: 'utf8', flag: 'w' });
    written.push(artifact.path);
  }
  return written;
}
