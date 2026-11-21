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

