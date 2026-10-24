import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { mkdirSync } from 'node:fs';
import { normalizeFullwidth } from './analyzer.ts';
import {
  ContentMigrationError,
  migrateLegacyDocument,
  parseContentDocument,
  toPosixPath,
} from './content.ts';
import type { ContentEntry, ContentIndex, MigrationMap } from './types.ts';

export const GENERATED_AT = '2026-10-28T00:00:00Z';
export const LEGACY_ARCHIVE = 'archive/legacy/2026玩家公告：01彩票安卓版版下载-国汇财经.md';

const SCHEMA_FIELD_ORDER = [
  'id',
  'title',
  'date',
  'source',
  'sourceSha256',
  'encoding',
  'lineEnding',
  'defangedLinks',
  'category',
  'keywordCount',
  'digestItemCount',
  'unresolvedSourceLinks',
  'tags',
] as const;

function yamlScalar(value: string | number | boolean | string[]): string {
  if (Array.isArray(value)) {
    return `[${value.map((item) => yamlScalar(item)).join(', ')}]`;
  }
  if (typeof value === 'boolean' || typeof value === 'number') {
    return String(value);
  }
  return JSON.stringify(value);
}

export function renderFrontMatter(entry: ContentEntry): string {
  const lines = ['---'];
  for (const key of SCHEMA_FIELD_ORDER) {
    const value: unknown = entry.frontMatter[key];
    if (value === undefined) continue;
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean' || Array.isArray(value)) {
      lines.push(`${key}: ${yamlScalar(value)}`);
    }
  }
  lines.push('---');
  return lines.join('\n');
}

