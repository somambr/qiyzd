import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { analyzeEncoding, extractLinks, extractMetadata, normalizeFullwidth } from './analyzer.ts';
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

