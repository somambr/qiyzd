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

