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
