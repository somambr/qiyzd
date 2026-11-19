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
