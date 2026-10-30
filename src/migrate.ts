/**
 * Derived artifact generation and verification.
 * Delegates loading/parsing/validation/rendering to `src/core/`.
 */

import { DEFAULT_ARCHIVE_PATH, DEFAULT_GENERATED_AT } from './core/constants.ts';
import { ContentMigrationError, describeError, QiyzdError } from './core/errors/index.ts';
import { loadBytes, toPosixPath } from './core/loader/index.ts';
import { buildGeneratedFile, renderEntryMarkdown, renderJsonFile } from './core/renderer/index.ts';
import { assertLfUtf8NoBom } from './core/validator/index.ts';
import { migrateLegacyDocument, parseContentDocument } from './content.ts';
import type { ContentEntry, ContentIndex, MigrationMap } from './types.ts';

export { GENERATED_AT } from './core/constants.ts';
export {
  renderEntryMarkdown,
  renderFrontMatter,
  formatTextReport,
  renderReport,
  type GeneratedFile,
} from './core/renderer/index.ts';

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

function renderKeywordBody(entry: ContentEntry): string {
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

function renderDigestBody(entry: ContentEntry): string {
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
    '> 遗留快报模块的归一化归档；所有原文链接缺失项显式标记为 \`null\`，不做猜测补全。',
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

export interface GeneratedFile {
  path: string;
  content: string;
  sha256: string;
}

export interface GeneratedArtifacts {
  files: GeneratedFile[];
  index: ContentIndex;
  migrationMap: MigrationMap;
}

export function generateArtifacts(options?: {
  archivePath?: string;
  generatedAt?: string;
}): GeneratedArtifacts {
  const archivePath = options?.archivePath ?? LEGACY_ARCHIVE;
  const generatedAt = options?.generatedAt ?? GENERATED_AT;
  const { index, migrationMap, entries } = migrateLegacyDocument({
    archivePath,
    generatedAt,
  });
  const sourceText = readFileSync(resolve(archivePath), 'utf8');
  const files: GeneratedFile[] = entries.map((entry) => {
    const content = renderEntryMarkdown(entry, sourceText);
    if (content.includes('\r')) {
      throw new ContentMigrationError(`Generated ${entry.path} contains CR characters`);
    }
    return {
      path: toPosixPath(entry.path),
      content,
      sha256: createHash('sha256').update(content, 'utf8').digest('hex'),
    };
  });
  files.push({
    path: 'content/index.json',
    content: JSON.stringify(index, null, 2) + '\n',
    sha256: createHash('sha256').update(JSON.stringify(index, null, 2) + '\n', 'utf8').digest('hex'),
  });
  files.push({
    path: 'content/migration-map.json',
    content: JSON.stringify(migrationMap, null, 2) + '\n',
    sha256: createHash('sha256').update(JSON.stringify(migrationMap, null, 2) + '\n', 'utf8').digest('hex'),
  });
  for (const jsonFile of files.slice(-2)) {
    const parsed = parseContentDocument(jsonFile.content);
    if (parsed.documentType !== (jsonFile.path === 'content/index.json' ? 'content-index' : 'migration-map')) {
      throw new ContentMigrationError(`Document type mismatch in ${jsonFile.path}`);
    }
  }
  return { files, index, migrationMap };
}

export function writeArtifacts(artifacts: GeneratedArtifacts, root = process.cwd()): string[] {
  const written: string[] = [];
  for (const file of artifacts.files) {
    const target = resolve(root, file.path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, file.content, { encoding: 'utf8', flag: 'w' });
    written.push(toPosixPath(file.path));
  }
  return written;
}

export function verifyArtifacts(artifacts: GeneratedArtifacts, root = process.cwd()): string[] {
  const errors: string[] = [];
  for (const file of artifacts.files) {
    const target = resolve(root, file.path);
    let actual: string;
    try {
      actual = readFileSync(target, 'utf8');
    } catch (error) {
      errors.push(`${file.path}: missing (${error instanceof Error ? error.message : String(error)})`);
      continue;
    }
    if (actual !== file.content) {
      errors.push(`${file.path}: content differs from generated output`);
    }
    if (actual.includes('\r') || actual.charCodeAt(0) === 0xfeff) {
      errors.push(`${file.path}: encoding violation (CR or BOM)`);
    }
  }
  return errors;
}

const isDirectRun =
  process.argv[1] !== undefined &&
  /migrate\.(ts|mjs|js)$/.test(process.argv[1].replace(/\\/g, '/'));

if (isDirectRun) {
  const checkOnly = process.argv.includes('--check');
  const artifacts = generateArtifacts();
  if (checkOnly) {
    const errors = verifyArtifacts(artifacts);
    if (errors.length) {
      process.stderr.write(`Artifact verification failed:\n${errors.join('\n')}\n`);
      process.exitCode = 1;
    } else {
      process.stdout.write(`Verified ${artifacts.files.length} derived artifacts.\n`);
    }
  } else {
    const written = writeArtifacts(artifacts);
    process.stdout.write(`Generated ${written.length} derived artifacts:\n${written.join('\n')}\n`);
  }
}
