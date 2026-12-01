import { readFileSync } from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzeEncoding,
  buildInventory,
  countDomainOccurrences,
  defangHost,
  defangUrl,
  detectLineEnding,
  extractLinks,
  extractMetadata,
  detectSections,
  normalizeDate,
  normalizeFullwidth,
  normalizeSource,
  normalizeTitle,
  splitLines,
  validateLinkTarget,
} from '../../../src/core/parser/index.ts';
import { DocumentAnalysisError, ParserError } from '../../../src/core/errors/index.ts';
import { MAX_DOCUMENT_BYTES } from '../../../src/core/constants.ts';
import { CONFIG, fixture, workspacePath } from '../../helpers.ts';

function assertParserCode(code: string, fn: () => unknown): void {
  assert.throws(fn, (error: unknown) => error instanceof ParserError && error.code === code, `expected ${code}`);
}

test('splitLines, detectLineEnding, and normalizeFullwidth handle mixed encodings', () => {
  assert.deepEqual(splitLines('a\r\nb\nc\rd'), ['a', 'b', 'c', 'd']);
  assert.equal(detectLineEnding('single line'), 'NONE');
  assert.equal(detectLineEnding('a\r\nb\r\n'), 'CRLF');
  assert.equal(detectLineEnding('a\nb\n'), 'LF');
  assert.equal(detectLineEnding('a\rb\r'), 'MIXED');
  assert.equal(detectLineEnding('a\r\nb\n'), 'MIXED');
  assert.equal(normalizeFullwidth('６６ＲＹ．ＶＩＰ ｖｉｐ０９'), '66RY.VIP vip09');
  assert.equal(normalizeFullwidth('ＡＺａｚ０９．'), 'AZaz09.');
});
