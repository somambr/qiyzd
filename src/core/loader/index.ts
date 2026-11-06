/**
 * Loading boundary: all filesystem reads and path resolution live here.
 * This module has no dependency on the parser, validator or renderer.
 */

import { existsSync, readFileSync, statSync } from 'node:fs';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { DEFAULT_BASELINE_PATH, DEFAULT_SCHEMA_PATH, MAX_DOCUMENT_BYTES } from '../constants.ts';
import { describeError, LoaderError } from '../errors/index.ts';
import type { BaselineConfig } from '../../types.ts';

export interface JsonSchemaNode {
  $ref?: string;
  oneOf?: JsonSchemaNode[];
  type?: string | string[];
  const?: unknown;
  enum?: unknown[];
  pattern?: string;
  minLength?: number;
  minimum?: number;
  minItems?: number;
  required?: string[];
  properties?: Record<string, JsonSchemaNode>;
  additionalProperties?: boolean;
  items?: JsonSchemaNode;
}

export interface JsonSchemaRoot extends JsonSchemaNode {
  $schema?: string;
  $id?: string;
  $defs?: Record<string, JsonSchemaNode>;
}

export interface LoadedFile {
  path: string;
  bytes: Uint8Array;
}

export function toPosixPath(path: string): string {
  return path.replace(/\\/g, '/').replace(/^\.\//, '');
}

export function resolveDocumentPath(path: string, root = process.cwd()): string {
  if (typeof path !== 'string' || path.trim().length === 0) {
    throw new LoaderError('IO_ERROR', 'Document path must not be empty');
  }
  if (path.includes('\0')) {
    throw new LoaderError('PATH_OUT_OF_BOUNDS', `Document path contains NUL byte: ${path}`);
  }
  return isAbsolute(path) ? path : resolve(root, path);
}

/**
 * Resolve a path relative to `root` and reject any traversal outside of it.
 * Absolute paths inside `root` are accepted; absolute paths elsewhere are rejected.
 */
export function resolveContainedPath(
  path: string,
  root = process.cwd(),
  label = 'path',
): string {
  const base = resolve(root);
  if (typeof path !== 'string' || path.trim().length === 0) {
    throw new LoaderError('IO_ERROR', `${label} must not be empty`);
  }
  if (path.includes('\0')) {
    throw new LoaderError('PATH_OUT_OF_BOUNDS', `${label} contains NUL byte`, {
      details: { path, root: base },
    });
  }
  const candidate = isAbsolute(path) ? resolve(path) : resolve(base, path);
  const rel = relative(base, candidate);
  if (rel === '' || rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
    throw new LoaderError('PATH_OUT_OF_BOUNDS', `${label} escapes workspace root: ${path}`, {
      details: { path, root: base, resolved: candidate },
    });
  }
  return candidate;
}

/** Reject path patterns that could escape a workspace when serialized into artifacts. */
export function assertSafeRelativePath(path: string, label = 'path'): void {
  if (typeof path !== 'string' || path.trim().length === 0) {
    throw new LoaderError('PATH_OUT_OF_BOUNDS', `${label} must not be empty`);
  }
  const normalized = toPosixPath(path);
  if (
    normalized.startsWith('/') ||
    normalized.startsWith('../') ||
    normalized.includes('/../') ||
    normalized.endsWith('/..') ||
    /^[a-zA-Z]:/.test(normalized) ||
    normalized.includes('\0') ||
    normalized.includes('\\') ||
    normalized.includes('//')
  ) {
    throw new LoaderError('PATH_OUT_OF_BOUNDS', `Unsafe relative ${label}: ${path}`, {
      details: { path },
    });
  }
}

/** Read a regular file with an explicit size guard. */
export function loadBytes(path: string, options: { root?: string; maxBytes?: number } = {}): LoadedFile {
  const target = options.root
    ? resolveContainedPath(path, options.root, 'Document path')
    : resolveDocumentPath(path);
  const maxBytes = options.maxBytes ?? MAX_DOCUMENT_BYTES;
  if (maxBytes <= 0) {
    throw new LoaderError('IO_ERROR', `Invalid maxBytes limit: ${maxBytes}`);
  }
  if (!existsSync(target)) {
    throw new LoaderError('FILE_NOT_FOUND', `Input file not found: ${target}`, {
      details: { path: target },
    });
  }
  let stats;
  try {
    stats = statSync(target);
  } catch (error) {
    throw new LoaderError('IO_ERROR', `Unable to stat file: ${target}`, {
      cause: error,
      details: { path: target },
    });
  }
  if (!stats.isFile()) {
    throw new LoaderError('NOT_A_FILE', `Input path is not a file: ${target}`, {
      details: { path: target },
    });
  }
  if (stats.size === 0) {
    throw new LoaderError('EMPTY_FILE', `Input file is empty: ${target}`, {
      details: { path: target },
    });
  }
  if (stats.size > maxBytes) {
    throw new LoaderError('FILE_TOO_LARGE', `Document exceeds maximum size of ${maxBytes} bytes`, {
      details: { path: target, bytes: stats.size, maxBytes },
    });
  }
  let bytes: Buffer;
  try {
    bytes = readFileSync(target);
  } catch (error) {
    throw new LoaderError('IO_ERROR', `Unable to read file: ${target}`, {
      cause: error,
      details: { path: target },
    });
  }
  if (bytes.length === 0) {
    throw new LoaderError('EMPTY_FILE', `Input file is empty: ${target}`, {
      details: { path: target },
    });
  }
  return { path: target, bytes };
}

export function loadText(path: string, options: { root?: string; maxBytes?: number } = {}): string {
  const { bytes } = loadBytes(path, options);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch (error) {
    throw new LoaderError('INVALID_ENCODING', `Input file is not valid UTF-8: ${path}`, {
      cause: error,
      details: { path },
    });
  }
}

export function parseJson<T = unknown>(
  raw: string,
  code: 'SCHEMA_LOAD_FAILED' | 'PARSE_FAILED',
  label: string,
): T {
  if (raw.trim().length === 0) {
    throw new LoaderError(code, `Empty ${label} JSON document`, { details: { label } });
  }
  try {
    return JSON.parse(raw) as T;
  } catch (error) {
    const errCode = code === 'SCHEMA_LOAD_FAILED' ? 'SCHEMA_LOAD_FAILED' : 'PARSE_FAILED';
    throw new LoaderError(errCode, `Invalid ${label} JSON: ${describeError(error)}`, {
      cause: error,
    });
  }
}

export function loadJsonDocument<T = unknown>(
  path: string,
  label = 'document',
  options: { root?: string; maxBytes?: number } = {},
): T {
  return parseJson<T>(loadText(path, options), 'PARSE_FAILED', label);
}

export function loadContentSchema(
  path = DEFAULT_SCHEMA_PATH,
  options: { root?: string } = {},
): JsonSchemaRoot {
  const loaded = loadJsonDocument<unknown>(path, 'content schema', options);
  if (!loaded || typeof loaded !== 'object' || Array.isArray(loaded)) {
    throw new LoaderError('SCHEMA_LOAD_FAILED', 'Content schema root must be an object', {
      details: { path },
    });
  }
  return loaded as JsonSchemaRoot;
}

export function loadBaseline(
  path = DEFAULT_BASELINE_PATH,
  options: { root?: string } = {},
): BaselineConfig {
  return loadJsonDocument<BaselineConfig>(path, 'baseline config', options);
}
