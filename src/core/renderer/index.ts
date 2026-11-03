/**
 * Rendering boundary: deterministic serialization of validated documents
 * into Markdown, JSON and human-readable CLI text.
 */

import { createHash } from 'node:crypto';
import { normalizeFullwidth } from '../parser/index.ts';
import { RendererError } from '../errors/index.ts';
import type { AnalysisReport, ContentEntry } from '../../types.ts';

export const SCHEMA_FIELD_ORDER = [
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

export interface GeneratedFile {
  path: string;
  content: string;
  sha256: string;
}

export function yamlScalar(value: string | number | boolean | string[]): string {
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

export function escapeTableCell(text: string): string {
  return text.replace(/\|/g, '\\|').replace(/\s+/g, ' ').trim();
}

export function renderAnnouncementBody(entry: ContentEntry, sourceText: string): string {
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

export function renderKeywordBody(entry: ContentEntry): string {
  const seen = new Set<string>();
  const rows = entry.keywords.filter((item) => {
    const key = `${item.keyword}|${item.domain}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  return [
    `# ${entry.normalizedTitle}`,
    '',
    `- 日期：${entry.date}`,
    `- 来源：${entry.source}`,
    `- 分类：${entry.category}`,
    `- 去重后条目：${rows.length}`,
    `- 归档校验：\`${entry.sourceSha256}\``,
    '',
    '> 遗留推广关键词清单的归一化归档；域名已去活化，仅用于内容审计。',
    '',
    '| 关键词 | 归一化域名 | 去活化域名 | 原始行号 |',
    '| --- | --- | --- | ---: |',
    ...rows.map(
      (item) =>
        `| ${escapeTableCell(item.keyword)} | ${escapeTableCell(item.domain)} | \`${escapeTableCell(item.defanged)}\` | ${item.line} |`,
    ),
    '',
  ].join('\n');
}

export function renderDigestBody(entry: ContentEntry): string {
  return [
    `# ${entry.normalizedTitle}`,
    '',
    `- 日期：${entry.date}`,
    `- 来源：${entry.source}`,
    `- 分类：${entry.category}`,
    `- 快报条目：${entry.digestItems.length}`,
    `- 未提供原文链接：${entry.digestItems.filter((item) => item.sourceUrl === null).length}`,
    `- 归档校验：\`${entry.sourceSha256}\``,
    '',
    '> 遗留快报模块的归一化归档；所有原文链接缺失项显式标记为 `null`，不做猜测补全。',
    '',
    '| ID | 原标题 | 简介 | 原文链接 | 原始行号 |',
    '| --- | --- | --- | --- | ---: |',
    ...entry.digestItems.map(
      (item) =>
        `| ${item.id} | ${escapeTableCell(item.title)} | ${escapeTableCell(item.summary)} | ${item.sourceUrl ?? 'null'} | ${item.line} |`,
    ),
    '',
  ].join('\n');
}

export function renderEntryMarkdown(entry: ContentEntry, sourceText: string): string {
  const body =
    entry.category === 'legacy-announcement'
      ? renderAnnouncementBody(entry, sourceText)
      : entry.category === 'legacy-keyword-list'
        ? renderKeywordBody(entry)
        : renderDigestBody(entry);
  return `${renderFrontMatter(entry)}\n${body}`;
}

export function buildGeneratedFile(path: string, content: string): GeneratedFile {
  if (content.includes('\r')) {
    throw new RendererError('RENDER_FAILED', `Generated ${path} contains CR characters`, {
      details: { path },
    });
  }
  return {
    path,
    content,
    sha256: createHash('sha256').update(content, 'utf8').digest('hex'),
  };
}

export function renderJsonFile(path: string, document: unknown): GeneratedFile {
  let content: string;
  try {
    content = JSON.stringify(document, null, 2) + '\n';
  } catch (error) {
    throw new RendererError('RENDER_FAILED', `Unable to serialize JSON for ${path}`, {
      cause: error,
      details: { path },
    });
  }
  return buildGeneratedFile(path, content);
}

export function formatTextReport(report: AnalysisReport): string {
  const { inventory, metadata, sections, domains, issues } = report;
  const lines = [
    `File: ${inventory.path}`,
    `SHA-256: ${inventory.sha256}`,
    `Bytes: ${inventory.bytes} | Chars: ${inventory.characters} | Lines: ${inventory.lines} (non-empty: ${inventory.nonEmptyLines})`,
    `Encoding: UTF-8 (valid=${inventory.encoding.validUtf8}, bom=${inventory.encoding.hasBom}, nul=${inventory.encoding.hasNullBytes})`,
    `Line endings: ${inventory.encoding.lineEnding} (CRLF=${inventory.encoding.crlfCount}, lone LF=${inventory.encoding.loneLfCount})`,
    `Title: ${metadata.title ?? '(none)'}`,
    `Update time: ${metadata.updateTime ?? '(none)'} | Author token: ${metadata.updateAuthorToken ?? '(none)'}`,
    `Digest entries: ${metadata.digestEntries} | Keyword entries: ${metadata.promotionalKeywordEntries} | Images: ${metadata.externalImages}`,
    'Sections:',
    ...sections.map((s) => `  - ${s.name}: ${s.startLine}-${s.endLine}`),
    'Domains:',
    ...Object.entries(domains).map(([d, n]) => `  - ${d}: ${n}`),
    'Issues:',
    ...issues.map((i) => `  - [${i.severity}] ${i.code} (${i.count}): ${i.message}`),
  ];
  return lines.join('\n') + '\n';
}

export function renderReport(report: AnalysisReport, format: 'json' | 'text'): string {
  if (format === 'json') {
    return renderJsonFile('$report', report).content;
  }
  return formatTextReport(report);
}
