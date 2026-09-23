import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type {
  AnalysisReport,
  EncodingInfo,
  FileInventory,
  Issue,
  IssueSeverity,
  LinkKind,
  LinkReference,
  Metadata,
  SectionRange,
} from './types.ts';

export const MAX_DOCUMENT_BYTES = 5 * 1024 * 1024;

export class DocumentAnalysisError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DocumentAnalysisError';
  }
}

const FULLWIDTH_DIGIT_START = 0xff10;
const FULLWIDTH_DIGIT_END = 0xff19;
const FULLWIDTH_UPPER_START = 0xff21;
const FULLWIDTH_UPPER_END = 0xff3a;
const FULLWIDTH_LOWER_START = 0xff41;
const FULLWIDTH_LOWER_END = 0xff5a;
const FULLWIDTH_DOT = 0xff0e;
const ASCII_DOT = 0x2e;

export function normalizeFullwidth(text: string): string {
  let out = '';
  for (const ch of text) {
    const cp = ch.codePointAt(0)!;
    if (cp >= FULLWIDTH_DIGIT_START && cp <= FULLWIDTH_DIGIT_END) {
      out += String.fromCharCode(cp - FULLWIDTH_DIGIT_START + 48);
    } else if (cp >= FULLWIDTH_UPPER_START && cp <= FULLWIDTH_UPPER_END) {
      out += String.fromCharCode(cp - FULLWIDTH_UPPER_START + 65);
    } else if (cp >= FULLWIDTH_LOWER_START && cp <= FULLWIDTH_LOWER_END) {
      out += String.fromCharCode(cp - FULLWIDTH_LOWER_START + 97);
    } else if (cp === FULLWIDTH_DOT) {
      out += '.';
    } else {
      out += ch;
    }
  }
  return out;
}

export function detectLineEnding(text: string): EncodingInfo['lineEnding'] {
  const crlf = (text.match(/\r\n/g) ?? []).length;
  const loneLf = (text.match(/(?<!\r)\n/g) ?? []).length;
  const loneCr = (text.match(/\r(?!\n)/g) ?? []).length;
  if (crlf === 0 && loneLf === 0 && loneCr === 0) return 'NONE';
  if (crlf > 0 && loneLf === 0 && loneCr === 0) return 'CRLF';
  if (crlf === 0 && loneCr === 0) return 'LF';
  return 'MIXED';
}
