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

function escapeTableCell(text: string): string {
  return text.replace(/\|/g, '\\|').replace(/\s+/g, ' ').trim();
}

function renderAnnouncementBody(entry: ContentEntry, sourceText: string): string {
  const lines = sourceText.split(/\r\n|\n|\r/);
  const seen = new Set<string>();
  const paragraphs: string[] = [];
  for (let i = 1; i < entry.sourceLines.endLine && i < lines.length; i += 1) {
    const line = lines[i].trim();
    if (!line || /<h1|<\/h1>/i.test(line) || /^更新时间[：:]/.test(line)) continue;
    const normalized = normalizeFullwidth(line).normalize('NFC');
    const key = normalized.replace(/\s+/g, ' ');
    if (seen.has(key)) continue;
    seen.add(key);
    const defanged = entry.links.reduce((acc, link) => {
      if (link.line !== i + 1) return acc;
      const rawNormalized = normalizeFullwidth(link.raw).trim();
      const bareDomain = rawNormalized.replace(/^www\./i, '');
      let next = acc.split(rawNormalized).join(`[${link.normalized}]`);
      if (bareDomain !== rawNormalized) {
        next = next.split(bareDomain).join(`[${link.normalized}]`);
      }
      return next;
    }, normalized);
    const cleaned = defanged.replace(/\s+/g, ' ').trim();
    if (cleaned.length < 8) continue;
    paragraphs.push(cleaned);
  }

  const uniqueLinks = new Map<string, number>();
  for (const link of entry.links) {
    if (!uniqueLinks.has(link.normalized)) uniqueLinks.set(link.normalized, link.line);
  }

  return [
    `# ${entry.normalizedTitle}`,
    '',
    `- 日期：${entry.date}`,
    `- 来源：${entry.source}`,
    `- 分类：${entry.category}`,
    `- 归档校验：\`${entry.sourceSha256}\``,
    '',
    '> 本条目由字节级保留的遗留公告派生；原文中的域名已全部去活化（defanged），不作为可点击链接或推广建议。',
    '',
    '## 归一化正文摘录',
    '',
    ...paragraphs.flatMap((paragraph) => [paragraph, '']),
    '## 去活化域名索引',
    '',
    '| 去活化域名 | 原始行号 |',
    '| --- | ---: |',
    ...Array.from(uniqueLinks, ([host, line]) => `| \`${escapeTableCell(host)}\` | ${line} |`),
    '',
  ].join('\n');
}

