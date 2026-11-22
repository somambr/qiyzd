/**
 * Deterministic indexer: builds a sorted catalog from previously inspected
 * content files. Pure over its inputs; no filesystem access here.
 */

import { createHash } from 'node:crypto';
import { assertSafeRelativePath, toPosixPath } from '../loader/index.ts';
import { RendererError } from '../errors/index.ts';
import type { ContentCatalog, Diagnostic, IndexedFile } from '../../types.ts';

export interface FileInspection {
  path: string;
  kind: 'markdown' | 'json';
  bytes: number;
  sha256: string;
  id: string | null;
  title: string | null;
  date: string | null;
  category: string | null;
  diagnostics: Diagnostic[];
}

const FRONT_MATTER_RE = /^---\n([\s\S]*?)\n---\n?/;

export function parseFrontMatter(content: string): Record<string, string> {
  const match = content.match(FRONT_MATTER_RE);
  if (!match) return {};
  const result: Record<string, string> = {};
  for (const line of match[1].split('\n')) {
    const pair = line.match(/^([A-Za-z][A-Za-z0-9_]*):\s*(.+?)\s*$/);
    if (!pair) continue;
    const value = pair[2].trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      result[pair[1]] = value.slice(1, -1);
    } else {
      result[pair[1]] = value;
    }
  }
  return result;
}

/** Stable identifier derived from the normalized workspace-relative path. */
export function pathToId(path: string): string {
  return toPosixPath(path)
    .toLowerCase()
    .replace(/\.(md|json)$/i, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export function buildContentCatalog(
  inspections: FileInspection[],
  options: { generatedAt: string; contentDir: string },
): ContentCatalog {
  const files: IndexedFile[] = inspections
    .map((item) => {
      assertSafeRelativePath(item.path, 'indexed file path');
      const errors = item.diagnostics.filter((d) => d.severity === 'error').length;
      const warnings = item.diagnostics.filter((d) => d.severity === 'warning').length;
      return {
        path: toPosixPath(item.path),
        kind: item.kind,
        bytes: item.bytes,
        sha256: item.sha256,
        id: item.id ?? pathToId(item.path),
        title: item.title,
        date: item.date,
        category: item.category,
        errors,
        warnings,
      };
    })
    .sort((a, b) => a.path.localeCompare(b.path, 'en'));

  const catalog: ContentCatalog = {
    documentType: 'content-catalog',
    schemaVersion: 1,
    generatedAt: options.generatedAt,
    contentDir: toPosixPath(options.contentDir),
    fileCount: files.length,
    errorCount: files.reduce((sum, file) => sum + file.errors, 0),
    warningCount: files.reduce((sum, file) => sum + file.warnings, 0),
    files,
  };
  return catalog;
}

export function serializeCatalog(catalog: ContentCatalog, path: string): string {
  let content: string;
  try {
    content = JSON.stringify(catalog, null, 2) + '\n';
  } catch (error) {
    throw new RendererError('INDEX_FAILED', `Unable to serialize catalog ${path}`, {
      cause: error,
      details: { path },
    });
  }
  if (content.includes('\r')) {
    throw new RendererError('INDEX_FAILED', `Catalog ${path} contains CR characters`);
  }
  return content;
}

export function sha256Text(content: string): string {
  return createHash('sha256').update(content, 'utf8').digest('hex');
}
