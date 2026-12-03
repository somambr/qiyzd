import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  assertLfUtf8NoBom,
  assertValidContentDocument,
  validateContentDocument,
  validateNode,
} from '../../../src/core/validator/index.ts';
import { loadContentSchema, type JsonSchemaNode, type JsonSchemaRoot } from '../../../src/core/loader/index.ts';
import { ContentSchemaError, ValidationError } from '../../../src/core/errors/index.ts';
import { CONFIG, fixture, workspacePath } from '../../helpers.ts';

const schema = loadContentSchema(CONFIG.paths.schema, { root: workspacePath('.') });

test('validateNode covers type, const, enum, pattern, minLength, minimum, and minItems', () => {
  const node: JsonSchemaNode = {
    type: 'object',
    required: ['name', 'count', 'tags'],
    properties: {
      name: { type: 'string', minLength: 2, pattern: '^[a-z]+$' },
      count: { type: 'integer', minimum: 1 },
      tags: { type: 'array', minItems: 1, items: { type: 'string', enum: ['a', 'b'] } },
      kind: { const: 'fixed' },
    },
    additionalProperties: false,
  };
  const root: JsonSchemaRoot = { $defs: {} };
  assert.deepEqual(validateNode({ name: 'abc', count: 1, tags: ['a'], kind: 'fixed' }, node, root), []);
  const errors = validateNode(
    { name: 'A', count: 0, tags: [], extra: true, kind: 'other' },
    node,
    root,
    '$',
  );
  assert.ok(errors.some((e) => e.includes('minLength 2')));
  assert.ok(errors.some((e) => e.includes('does not match')));
  assert.ok(errors.some((e) => e.includes('below minimum 1')));
  assert.ok(errors.some((e) => e.includes('minItems 1')));
  assert.ok(errors.some((e) => e.includes('expected const')));
  assert.ok(errors.some((e) => e.includes('unexpected property "extra"')));
  assert.ok(errors.some((e) => e.includes('missing required property')));
  assert.ok(validateNode('x', { type: ['string', 'null'] }, root).length === 0);
  assert.ok(validateNode(null, { type: ['string', 'null'] }, root).length === 0);
  assert.ok(validateNode(1.5, { type: 'integer' }, root).some((e) => e.includes('expected type integer')));
  assert.ok(validateNode(1.5, { type: 'number' }, root).length === 0);
  assert.ok(validateNode('x', { enum: ['a', 'b'] }, root).some((e) => e.includes('not in enum')));
});

test('validateNode resolves $ref and rejects unsupported schemas', () => {
  const root: JsonSchemaRoot = {
    $defs: { 'a/b': { type: 'string', minLength: 3 } },
  };
  assert.deepEqual(validateNode('abcd', { $ref: '#/$defs/a~1b' }, root), []);
  assert.ok(validateNode('a', { $ref: '#/$defs/a~1b' }, root).some((e) => e.includes('minLength 3')));
  assert.throws(() => validateNode('x', { $ref: 'external.json#/x' }, root), ContentSchemaError);
  assert.throws(() => validateNode('x', { $ref: '#/$defs/missing' }, root), ContentSchemaError);
  assert.throws(() => validateNode('x', { type: 'symbol' }, root), ContentSchemaError);
});

test('oneOf requires exactly one matching branch', () => {
  const root: JsonSchemaRoot = {
    oneOf: [{ type: 'string' }, { type: 'number' }],
  };
  assert.deepEqual(validateNode('ok', root, root), []);
  assert.deepEqual(validateNode(7, root, root), []);
  const errors = validateNode(true, root, root);
  assert.equal(errors[0], '$: expected exactly one oneOf branch, matched 0');
  const both: JsonSchemaRoot = { oneOf: [{ minLength: 1 }, { type: 'string' }] };
  assert.equal(validateNode('ok', both, both)[0], '$: expected exactly one oneOf branch, matched 2');
});

test('validateContentDocument accepts committed fixtures and rejects invalid documents', () => {
  const valid = JSON.parse(readFileSync(fixture('valid', 'sample.json'), 'utf8'));
  assert.deepEqual(validateContentDocument(valid, schema), { valid: true, errors: [] });
  const invalid = JSON.parse(readFileSync(fixture('invalid', 'invalid-content-index.json'), 'utf8'));
  const result = validateContentDocument(invalid, schema);
  assert.equal(result.valid, false);
  assert.ok(result.errors.some((e) => e.includes('lineEnding')));
  assert.ok(result.errors.some((e) => e.includes('sourceArchive.path')));
  assert.ok(result.errors.some((e) => e.includes('sourceArchive.sha256')));
  assert.ok(result.errors.some((e) => e.includes('entries[0].date')));
  assert.ok(result.errors.some((e) => e.includes('unexpected property "unexpected"')));
  assert.deepEqual(validateContentDocument(null, schema).errors, ['$: expected exactly one oneOf branch, matched 0']);
});

test('assertValidContentDocument and assertLfUtf8NoBom throw typed errors', () => {
  const valid = JSON.parse(readFileSync(fixture('valid', 'sample.json'), 'utf8'));
  assert.doesNotThrow(() => assertValidContentDocument(valid, schema));
  assert.throws(() => assertValidContentDocument({ documentType: 'unknown' }, schema), ContentSchemaError);
  assert.doesNotThrow(() => assertLfUtf8NoBom('line 1\nline 2\n', 'content/index.json'));
  assert.throws(() => assertLfUtf8NoBom('line 1\r\n', 'content/index.json'), ValidationError);
  assert.throws(() => assertLfUtf8NoBom('\ufeffline 1\n', 'content/index.json'), ValidationError);
});
