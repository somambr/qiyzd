import test from 'node:test';
import assert from 'node:assert/strict';
import { buildContentCatalog, parseFrontMatter, pathToId, serializeCatalog, sha256Text, type FileInspection } from '../../../src/core/indexer/index.ts';
import { LoaderError, RendererError } from '../../../src/core/errors/index.ts';
import { readFileSync } from 'node:fs';
import { fixture, workspacePath } from '../../helpers.ts';

function inspection(overrides: Partial<FileInspection> = {}): FileInspection {
  return {
    path: 'content/announcements/legacy-announcement-20260924.md',
    kind: 'markdown',
    bytes: 100,
    sha256: 'a'.repeat(64),
    id: null,
    title: '示例公告',
    date: '2026-09-24',
    category: 'legacy-announcement',
    diagnostics: [],
    ...overrides,
  };
}
