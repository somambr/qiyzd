/**
 * Validation boundary: JSON Schema evaluation and artifact contract checks.
 * Reads schema objects via the loader interface, never the filesystem directly.
 */

import { loadContentSchema, type JsonSchemaNode, type JsonSchemaRoot } from '../loader/index.ts';
import { ContentSchemaError, ValidationError } from '../errors/index.ts';
import type { ContentDocument } from '../../types.ts';

export interface ValidationResult {
  valid: boolean;
  errors: string[];
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function resolveRef(ref: string, root: JsonSchemaRoot): JsonSchemaNode {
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
  return current as JsonSchemaNode;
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

export function validateNode(
  value: unknown,
  node: JsonSchemaNode,
  root: JsonSchemaRoot,
  path = '$',
): string[] {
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

export function validateContentDocument(
  document: ContentDocument | unknown,
  schema: JsonSchemaRoot = loadContentSchema(),
): ValidationResult {
  const errors = validateNode(document, schema, schema, '$');
  return { valid: errors.length === 0, errors };
}

export function assertValidContentDocument(
  document: ContentDocument | unknown,
  schema: JsonSchemaRoot = loadContentSchema(),
): void {
  const result = validateContentDocument(document, schema);
  if (!result.valid) {
    throw new ContentSchemaError(
      `Content document failed schema validation:\n${result.errors.join('\n')}`,
      result.errors,
    );
  }
}

export function assertLfUtf8NoBom(content: string, path: string): void {
  if (content.includes('\r') || content.charCodeAt(0) === 0xfeff) {
    throw new ValidationError(
      `Generated ${path} must be LF UTF-8 without BOM`,
      [`${path}: contains CR or BOM`],
      { details: { path } },
    );
  }
}
