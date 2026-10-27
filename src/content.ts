/**
 * Content migration facade and orchestration.
 *
 * Loading, parsing, validation and rendering implementations live under
 * `src/core/`; this module coordinates them into derived content artifacts
 * while keeping the byte-exact legacy archive untouched.
 */

import { createHash } from 'node:crypto';
import { DEFAULT_ARCHIVE_PATH, DEFAULT_BASELINE_PATH } from './core/constants.ts';
import {
  ContentMigrationError,
  ContentSchemaError,
  describeError,
  LoaderError,
  QiyzdError,
} from './core/errors/index.ts';
import {
  loadBaseline,
  loadBytes,
  loadContentSchema,
  toPosixPath,
  type JsonSchemaRoot,
} from './core/loader/index.ts';
import {
  analyzeEncoding,
  defangHost,
  defangUrl,
  extractLinks,
  extractMetadata,
  normalizeDate,
  normalizeFullwidth,
  normalizeSource,
  normalizeTitle,
  splitLines,
} from './core/parser/index.ts';
import { assertValidContentDocument, validateContentDocument } from './core/validator/index.ts';
import type {
  BaselineConfig,
  ContentArchiveReference,
  ContentDocument,
  ContentEntry,
  ContentIndex,
  DigestItem,
  KeywordItem,
  MigrationMap,
  MigrationRecord,
  NormalizedLink,
} from './types.ts';

export class ContentMigrationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ContentMigrationError';
  }
}

export class ContentSchemaError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ContentSchemaError';
  }
}

const SCHEMA_PATH = resolve('config/content-schema.json');

interface SchemaNode {
  $ref?: string;
  oneOf?: SchemaNode[];
  type?: string | string[];
  const?: unknown;
  enum?: unknown[];
  pattern?: string;
  minLength?: number;
  minimum?: number;
  minItems?: number;
  required?: string[];
  properties?: Record<string, SchemaNode>;
  additionalProperties?: boolean;
  items?: SchemaNode;
}

interface SchemaRoot extends SchemaNode {
  $defs?: Record<string, SchemaNode>;
}

export function loadContentSchema(path = SCHEMA_PATH): SchemaRoot {
  const raw = readFileSync(path, 'utf8');
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new ContentSchemaError(
      `Invalid content schema JSON: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new ContentSchemaError('Content schema root must be an object');
  }
  return parsed as SchemaRoot;
}

function resolveRef(ref: string, root: SchemaRoot): SchemaNode {
  if (!ref.startsWith('#/')) {
    throw new ContentSchemaError(`Unsupported schema reference: ${ref}`);
  }
  const parts = ref.slice(2).split('/');
  let current: unknown = root;
  for (const part of parts) {
    if (!current || typeof current !== 'object' || Array.isArray(current)) {
      throw new ContentSchemaError(`Unresolvable schema reference: ${ref}`);
    }
    current = (current as Record<string, unknown>)[part.replace(/~1/g, '/').replace(/~0/g, '~')];
  }
  if (!current || typeof current !== 'object') {
    throw new ContentSchemaError(`Unresolvable schema reference: ${ref}`);
  }
  return current as SchemaNode;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function matchesType(value: unknown, type: string): boolean {
  switch (type) {
    case 'object':
      return isObject(value);
    case 'array':
      return Array.isArray(value);
    case 'string':
      return typeof value === 'string';
    case 'integer':
      return typeof value === 'number' && Number.isInteger(value);
    case 'number':
      return typeof value === 'number' && Number.isFinite(value);
    case 'boolean':
      return typeof value === 'boolean';
    case 'null':
      return value === null;
    default:
      throw new ContentSchemaError(`Unsupported schema type: ${type}`);
  }
}

function validateNode(value: unknown, node: SchemaNode, root: SchemaRoot, path: string): string[] {
  const errors: string[] = [];
  const active = node.$ref ? resolveRef(node.$ref, root) : node;

  if (active.oneOf) {
    const branchErrors = active.oneOf.map((candidate) =>
      validateNode(value, candidate, root, path),
    );
    const matched = branchErrors.filter((candidate) => candidate.length === 0).length;
    if (matched !== 1) {
      errors.push(`${path}: expected exactly one oneOf branch, matched ${matched}`);
      for (const candidate of branchErrors) {
        if (candidate.length > 0) errors.push(...candidate.slice(0, 5));
      }
    }
    return errors;
  }

  if (active.type !== undefined) {
    const types = Array.isArray(active.type) ? active.type : [active.type];
    if (!types.some((type) => matchesType(value, type))) {
      errors.push(`${path}: expected type ${types.join('|')}, got ${value === null ? 'null' : typeof value}`);
      return errors;
    }
  }
  if (active.const !== undefined && value !== active.const) {
    errors.push(`${path}: expected const ${JSON.stringify(active.const)}, got ${JSON.stringify(value)}`);
  }
  if (active.enum && !active.enum.includes(value)) {
    errors.push(`${path}: value ${JSON.stringify(value)} not in enum ${JSON.stringify(active.enum)}`);
  }
  if (typeof value === 'string') {
    if (active.minLength !== undefined && value.length < active.minLength) {
      errors.push(`${path}: string shorter than minLength ${active.minLength}`);
    }
    if (active.pattern && !new RegExp(active.pattern).test(value)) {
      errors.push(`${path}: string ${JSON.stringify(value)} does not match ${active.pattern}`);
    }
  }
  if (typeof value === 'number' && active.minimum !== undefined && value < active.minimum) {
    errors.push(`${path}: number ${value} below minimum ${active.minimum}`);
  }
  if (Array.isArray(value)) {
    if (active.minItems !== undefined && value.length < active.minItems) {
      errors.push(`${path}: array shorter than minItems ${active.minItems}`);
    }
    if (active.items) {
      value.forEach((item, index) => {
        errors.push(...validateNode(item, active.items!, root, `${path}[${index}]`));
      });
    }
  }
  if (isObject(value)) {
    for (const key of active.required ?? []) {
      if (!(key in value)) {
        errors.push(`${path}: missing required property "${key}"`);
      }
    }
    for (const [key, child] of Object.entries(active.properties ?? {})) {
      if (key in value) {
        errors.push(...validateNode(value[key], child, root, `${path}.${key}`));
      }
    }
    if (active.additionalProperties === false) {
      for (const key of Object.keys(value)) {
        if (!(key in (active.properties ?? {}))) {
          errors.push(`${path}: unexpected property "${key}"`);
        }
      }
    }
  }
  return errors;
}

export interface ValidationResult {
  valid: boolean;
  errors: string[];
}

export function validateContentDocument(
  document: ContentDocument | unknown,
  schema: SchemaRoot = loadContentSchema(),
): ValidationResult {
  const errors = validateNode(document, schema, schema, '$');
  return { valid: errors.length === 0, errors };
}

export function parseContentDocument(
  raw: string,
  schema: SchemaRoot = loadContentSchema(),
): ContentDocument {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new ContentSchemaError(
      `Invalid content JSON: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  const result = validateContentDocument(parsed, schema);
  if (!result.valid) {
    throw new ContentSchemaError(`Content document failed schema validation:\n${result.errors.join('\n')}`);
  }
  return parsed as ContentDocument;
}

export function toPosixPath(path: string): string {
  return path.replace(/\\/g, '/').replace(/^\.\//, '');
}

export function normalizeDate(raw: string): string {
  const match = raw.match(/(\d{4})-(\d{2})-(\d{2})/);
  if (!match) {
    throw new ContentMigrationError(`Unable to extract ISO date from: ${raw}`);
  }
  const date = `${match[1]}-${match[2]}-${match[3]}`;
  const parsed = new Date(`${date}T00:00:00Z`);
  if (
    Number.isNaN(parsed.getTime()) ||
    parsed.toISOString().slice(0, 10) !== date
  ) {
    throw new ContentMigrationError(`Invalid calendar date: ${date}`);
  }
  return date;
}

export function defangHost(raw: string): string {
  const ascii = normalizeFullwidth(raw).toLowerCase().trim();
  const withoutScheme = ascii.replace(/^https?:\/\//, '');
  const host = withoutScheme.split(/[/?#]/, 1)[0].replace(/^www\./, '').replace(/[.:]+$/, '');
  if (!/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(host)) {
    throw new ContentMigrationError(`Unable to defang host: ${raw}`);
  }
  return host.replace('.', '[.]');
}

export function defangUrl(raw: string): string {
  const ascii = normalizeFullwidth(raw).toLowerCase().trim();
  const withoutScheme = ascii.replace(/^https?:\/\//, '');
  const slash = withoutScheme.search(/[/?#]/);
  if (slash === -1) return defangHost(withoutScheme);
  return `${defangHost(withoutScheme.slice(0, slash))}${withoutScheme.slice(slash)}`;
}

export function normalizeTitle(raw: string): string {
  const ascii = normalizeFullwidth(raw).normalize('NFC');
  const withoutLinks = ascii
    .replace(/https?:\/\/\S+/gi, ' ')
    .replace(/\b(?:WWW\.)?[A-Z0-9-]+\.[A-Z]{2,}(?:\.[A-Z]{2,})?\b/gi, ' ')
    .replace(/[０-９Ａ-Ｚａ-ｚ．]{4,}/g, ' ')
    .replace(/点击进入注册即可|点击注册即可|点击进入注册|点击开户|点击注册/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/[\s:：\-—·|]+$/g, '')
    .trim();
  if (!withoutLinks) {
    throw new ContentMigrationError('Title normalization produced an empty string');
  }
  return withoutLinks;
}

function normalizeSource(raw: string): string {
  return normalizeFullwidth(raw).normalize('NFC').replace(/\s+/g, ' ').trim();
}

function extractKeywordItems(text: string): KeywordItem[] {
  const items: KeywordItem[] = [];
  const keywordRe = /^(.+?)\s*✅网[：:]\s*([０-９Ａ-Ｚａ-ｚ．]+)/;
  text.split(/\r\n|\n|\r/).forEach((line, index) => {
    const match = line.match(keywordRe);
    if (!match) return;
    const keyword = match[1].trim();
    const domain = normalizeFullwidth(match[2]).toUpperCase().trim();
    items.push({
      keyword,
      domain,
      defanged: defangHost(domain),
      line: index + 1,
    });
  });
  return items;
}

function extractDigestItems(text: string): DigestItem[] {
  const lines = text.split(/\r\n|\n|\r/);
  const items: DigestItem[] = [];
  const sourceLinkRe = /原文链接[：:]\s*(\S+)?/;
  for (let i = 0; i < lines.length; i += 1) {
    const titleMatch = lines[i].match(/^原标题[：:]\s*(.+?)\s*$/);
    if (!titleMatch) continue;
    const summaryMatch = lines[i + 1]?.match(/^简介[：:]\s*(.+?)\s*$/);
    const linkLine = lines[i + 2] ?? '';
    const linkMatch = linkLine.match(sourceLinkRe);
    const url = linkMatch?.[1]?.trim() ?? '';
    items.push({
      id: `digest-${String(items.length + 1).padStart(2, '0')}`,
      title: titleMatch[1].trim(),
      summary: summaryMatch?.[1]?.trim() ?? '',
      source: 'AI Builders Digest',
      sourceUrl: url ? defangUrl(url) : null,
      line: i + 1,
    });
  }
  return items;
}

function buildNormalizedLinks(links: NormalizedLink[]): NormalizedLink[] {
  return links.map((link) => ({
    raw: link.raw,
    normalized: defangUrl(link.normalized),
    kind: link.kind,
    line: link.line,
    defanged: true,
  }));
}

export interface MigrationOptions {
  archivePath: string;
  baselinePath?: string;
  generatedAt: string;
}

export interface MigrationResult {
  index: ContentIndex;
  migrationMap: MigrationMap;
  entries: ContentEntry[];
  archiveReference: ContentArchiveReference;
}

export function migrateLegacyDocument(options: MigrationOptions): MigrationResult {
  const baselinePath = options.baselinePath ?? resolve('config/baseline.json');
  let baseline: BaselineConfig;
  try {
    baseline = JSON.parse(readFileSync(baselinePath, 'utf8')) as BaselineConfig;
  } catch (error) {
    throw new ContentMigrationError(
      `Unable to read baseline config: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  const archivePath = resolve(options.archivePath);
  const bytes = readFileSync(archivePath);
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  if (sha256 !== baseline.preservation.sha256 || bytes.length !== baseline.preservation.bytes) {
    throw new ContentMigrationError(
      'Archived legacy file does not match baseline checksum/byte length; migration aborted',
    );
  }
  const encoding = analyzeEncoding(bytes);
  if (!encoding.validUtf8 || encoding.hasBom || encoding.hasNullBytes || encoding.lineEnding !== 'CRLF') {
    throw new ContentMigrationError('Archived legacy file encoding does not match baseline expectations');
  }
  const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  const metadata = extractMetadata(text);
  const keywords = extractKeywordItems(text);
  const digestItems = extractDigestItems(text);
  const normalizedLinks = buildNormalizedLinks(extractLinks(text));
  const date = metadata.updateTime
    ? normalizeDate(metadata.updateTime)
    : normalizeDate(metadata.digestHeader ?? baseline.metadata.filenameTitle);
  const filenameTitle = normalizeSource(baseline.metadata.filenameTitle);
  const title = normalizeTitle(metadata.title ?? filenameTitle);
  const sourcePath = toPosixPath(options.archivePath);

  const archiveReference: ContentArchiveReference = {
    path: toPosixPath(baseline.preservation.archivedPath),
    sha256,
    bytes: bytes.length,
    characters: encoding.validUtf8 ? text.length : baseline.preservation.characters,
    lines: baseline.preservation.lines,
    encoding: 'utf-8',
    lineEnding: 'CRLF',
    bom: false,
    baselineSchemaVersion: baseline.schemaVersion,
  };

  const sharedRules = ['R01-NFKC-ASCII', 'R02-LF-UTF8-NOBOM', 'R03-DEFANG-LINKS', 'R04-ISO-DATE'];
  const entries: ContentEntry[] = [
    {
      id: 'legacy-announcement-20260924',
      title: metadata.title ?? filenameTitle,
      normalizedTitle: title,
      date,
      dateSource: 'document-update-time',
      source: filenameTitle,
      sourcePath,
      sourceSha256: sha256,
      sourceLines: { startLine: 1, endLine: 72 },
      category: 'legacy-announcement',
      status: 'archived-normalized',
      path: 'content/announcements/legacy-announcement-20260924.md',
      encoding: 'utf-8',
      lineEnding: 'LF',
      bom: false,
      frontMatter: {
        id: 'legacy-announcement-20260924',
        title,
        date,
        source: filenameTitle,
        sourceSha256: sha256,
        encoding: 'utf-8',
        lineEnding: 'LF',
        defangedLinks: true,
        category: 'legacy-announcement',
        tags: ['archived', 'normalized', 'gambling-promotion'],
      },
      links: normalizedLinks.filter((link) => link.line <= 72),
      keywords: [],
      digestItems: [],
      tags: ['archived', 'normalized', 'gambling-promotion'],
      migration: {
        entryId: 'legacy-announcement-20260924',
        legacyPath: archiveReference.path,
        legacySections: ['promotional-banner', 'narrative-and-links'],
        legacyLines: [{ startLine: 1, endLine: 72 }],
        strategy: 'extract-and-defang',
        ruleIds: [...sharedRules, 'R05-HTML-HEADING'],
        preservedOriginal: true,
      },
    },
    {
      id: 'legacy-keyword-list-20260924',
      title: '关键词推广清单（归档归一）',
      normalizedTitle: '关键词推广清单',
      date,
      dateSource: 'document-update-time',
      source: filenameTitle,
      sourcePath,
      sourceSha256: sha256,
      sourceLines: { startLine: 73, endLine: 373 },
      category: 'legacy-keyword-list',
      status: 'archived-normalized',
      path: 'content/announcements/legacy-keyword-list-20260924.md',
      encoding: 'utf-8',
      lineEnding: 'LF',
      bom: false,
      frontMatter: {
        id: 'legacy-keyword-list-20260924',
        title: '关键词推广清单',
        date,
        source: filenameTitle,
        sourceSha256: sha256,
        encoding: 'utf-8',
        lineEnding: 'LF',
        defangedLinks: true,
        category: 'legacy-keyword-list',
        keywordCount: keywords.length,
        tags: ['archived', 'normalized', 'keyword-list'],
      },
      links: normalizedLinks.filter((link) => link.line >= 73 && link.line <= 373),
      keywords,
      digestItems: [],
      tags: ['archived', 'normalized', 'keyword-list'],
      migration: {
        entryId: 'legacy-keyword-list-20260924',
        legacyPath: archiveReference.path,
        legacySections: ['keyword-list'],
        legacyLines: [{ startLine: 73, endLine: 373 }],
        strategy: 'normalize-list',
        ruleIds: [...sharedRules, 'R06-KEYWORD-TABLE'],
        preservedOriginal: true,
      },
    },
    {
      id: 'legacy-digest-feed-20260924',
      title: 'AI Builders Digest 今日热点快报（归档归一）',
      normalizedTitle: 'AI Builders Digest 今日热点快报',
      date,
      dateSource: 'digest-header',
      source: 'AI Builders Digest',
      sourcePath,
      sourceSha256: sha256,
      sourceLines: { startLine: 376, endLine: 455 },
      category: 'legacy-digest-feed',
      status: 'archived-normalized',
      path: 'content/announcements/legacy-digest-feed-20260924.md',
      encoding: 'utf-8',
      lineEnding: 'LF',
      bom: false,
      frontMatter: {
        id: 'legacy-digest-feed-20260924',
        title: 'AI Builders Digest 今日热点快报',
        date,
        source: 'AI Builders Digest',
        sourceSha256: sha256,
        encoding: 'utf-8',
        lineEnding: 'LF',
        defangedLinks: true,
        category: 'legacy-digest-feed',
        digestItemCount: digestItems.length,
        unresolvedSourceLinks: digestItems.filter((item) => item.sourceUrl === null).length,
        tags: ['archived', 'normalized', 'digest-feed'],
      },
      links: normalizedLinks.filter((link) => link.line >= 376),
      keywords: [],
      digestItems,
      tags: ['archived', 'normalized', 'digest-feed'],
      migration: {
        entryId: 'legacy-digest-feed-20260924',
        legacyPath: archiveReference.path,
        legacySections: ['digest-feed'],
        legacyLines: [{ startLine: 376, endLine: 455 }],
        strategy: 'normalize-digest',
        ruleIds: [...sharedRules, 'R07-DIGEST-RECORDS'],
        preservedOriginal: true,
      },
    },
  ];

  const index: ContentIndex = {
    documentType: 'content-index',
    schemaVersion: 2,
    generatedAt: options.generatedAt,
    encoding: 'utf-8',
    lineEnding: 'LF',
    bom: false,
    sourceArchive: archiveReference,
    entries,
    summary: {
      entryCount: entries.length,
      normalizedLinkCount: entries.reduce((sum, entry) => sum + entry.links.length, 0),
      keywordCount: keywords.length,
      digestItemCount: digestItems.length,
      unresolvedSourceLinks: digestItems.filter((item) => item.sourceUrl === null).length,
    },
  };

  const migrationMap: MigrationMap = {
    documentType: 'migration-map',
    schemaVersion: 2,
    generatedAt: options.generatedAt,
    sourceArchive: archiveReference,
    transformations: [
      { id: 'R01-NFKC-ASCII', description: 'Normalize fullwidth alphanumerics and fullwidth dot to ASCII/NFKC.' },
      { id: 'R02-LF-UTF8-NOBOM', description: 'Emit derived artifacts as UTF-8 without BOM using LF line endings.' },
      { id: 'R03-DEFANG-LINKS', description: 'Convert domains and URLs into non-clickable defanged host tokens.' },
      { id: 'R04-ISO-DATE', description: 'Normalize document timestamps to YYYY-MM-DD and validate the calendar date.' },
      { id: 'R05-HTML-HEADING', description: 'Unwrap nested <strong><h1> heading into a plain title string.' },
      { id: 'R06-KEYWORD-TABLE', description: 'Split keyword-list lines into keyword, domain, defanged host and source line.' },
      { id: 'R07-DIGEST-RECORDS', description: 'Group 原标题/简介/原文链接 triplets into structured digest entries.' },
    ],
    fieldMappings: [
      { target: 'title', source: '<h1> heading inside <strong>', rule: 'R05-HTML-HEADING' },
      { target: 'normalizedTitle', source: 'title', rule: 'R01-NFKC-ASCII + strip promotional domain and CTA' },
      { target: 'date', source: '更新时间 / AI Builders Digest header', rule: 'R04-ISO-DATE' },
      { target: 'source', source: 'baseline.metadata.filenameTitle or digest header', rule: 'NFC whitespace collapse' },
      { target: 'sourceSha256', source: 'archive/legacy byte-exact file', rule: 'SHA-256 verification against baseline' },
      { target: 'links[].normalized', source: 'fullwidth/ascii/http/markdown links', rule: 'R01-NFKC-ASCII + R03-DEFANG-LINKS' },
      { target: 'keywords[]', source: '✅网： lines 73-373', rule: 'R06-KEYWORD-TABLE' },
      { target: 'digestItems[]', source: '原标题/简介/原文链接 lines 376-455', rule: 'R07-DIGEST-RECORDS' },
    ],
    mappings: entries.map((entry) => entry.migration),
    sectionMappings: [
      { name: 'promotional-banner', startLine: 1, endLine: 1, targetId: 'legacy-announcement-20260924' },
      { name: 'narrative-and-links', startLine: 2, endLine: 72, targetId: 'legacy-announcement-20260924' },
      { name: 'keyword-list', startLine: 73, endLine: 373, targetId: 'legacy-keyword-list-20260924' },
      { name: 'digest-feed', startLine: 376, endLine: 455, targetId: 'legacy-digest-feed-20260924' },
    ],
    verification: {
      archiveUnmodified: true,
      sha256MatchesBaseline: true,
      derivedArtifactsOnly: true,
    },
  };

  const schema = loadContentSchema();
  for (const doc of [index, migrationMap]) {
    const result = validateContentDocument(doc, schema);
    if (!result.valid) {
      throw new ContentSchemaError(`Generated ${doc.documentType} is invalid:\n${result.errors.join('\n')}`);
    }
  }

  return { index, migrationMap, entries, archiveReference };
}
