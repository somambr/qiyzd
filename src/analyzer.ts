/**
 * Legacy analysis facade backed by `src/core/parser/`.
 * Retains the historical analyzer contract while sharing the core parsing logic.
 */

import { loadBytes } from './core/loader/index.ts';
import { DocumentAnalysisError } from './core/errors/index.ts';
import {
  analyzeEncoding,
  buildInventory,
  countDomainOccurrences,
  detectSections,
  extractLinks,
  extractMetadata,
  splitLines,
} from './core/parser/index.ts';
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

export function analyzeEncoding(bytes: Uint8Array): EncodingInfo {
  if (bytes.length > MAX_DOCUMENT_BYTES) {
    throw new DocumentAnalysisError(
      `Document exceeds maximum size of ${MAX_DOCUMENT_BYTES} bytes`,
    );
  }
  const hasBom =
    bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
  const hasNullBytes = bytes.includes(0);
  let validUtf8 = true;
  let text = '';
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    validUtf8 = false;
    text = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  }
  const body = hasBom ? text.slice(1) : text;
  const crlfCount = (body.match(/\r\n/g) ?? []).length;
  const loneLfCount = (body.match(/(?<!\r)\n/g) ?? []).length;
  return {
    encoding: 'utf-8',
    validUtf8,
    hasBom,
    hasNullBytes,
    lineEnding: detectLineEnding(body),
    crlfCount,
    loneLfCount,
    trailingNewline: body.length > 0 && (body.endsWith('\n') || body.endsWith('\r')),
  };
}

export function buildInventory(path: string, bytes: Uint8Array): FileInventory {
  if (bytes.length > MAX_DOCUMENT_BYTES) {
    throw new DocumentAnalysisError(
      `Document exceeds maximum size of ${MAX_DOCUMENT_BYTES} bytes`,
    );
  }
  const encoding = analyzeEncoding(bytes);
  const text = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  const body = encoding.hasBom ? text.slice(1) : text;
  const lines = body.split(/\r\n|\n|\r/);
  const hasTrailing = lines.length > 1 && lines[lines.length - 1] === '';
  const logicalLines = hasTrailing ? lines.slice(0, -1) : lines;
  return {
    path,
    bytes: bytes.length,
    characters: body.length,
    lines: logicalLines.length,
    nonEmptyLines: logicalLines.filter((line) => line.trim().length > 0).length,
    sha256: createHash('sha256').update(bytes).digest('hex'),
    encoding,
  };
}

const FULLWIDTH_DOMAIN_RE = /[０-９Ａ-Ｚａ-ｚ．]{4,}/g;
const ASCII_DOMAIN_RE = /\b(?:WWW\.)[A-Z0-9.-]+\.[A-Z]{2,}\b/gi;
const HTTP_URL_RE = /https?:\/\/[^\s<>()\[\]]+/gi;
const MARKDOWN_IMAGE_RE = /!\[([^\]]*)\]\(([^)]+)\)/g;

export function extractLinks(text: string): LinkReference[] {
  const lines = text.split(/\r\n|\n|\r/);
  const links: LinkReference[] = [];
  const seen = new Set<string>();
  const push = (raw: string, kind: LinkKind, line: number, normalized?: string) => {
    const value = normalized ?? normalizeFullwidth(raw);
    const key = `${line}:${kind}:${value}`;
    if (seen.has(key)) return;
    seen.add(key);
    links.push({ raw, normalized: value, kind, line });
  };

  lines.forEach((lineText, index) => {
    const line = index + 1;
    for (const match of lineText.matchAll(HTTP_URL_RE)) {
      push(match[0], 'http-url', line);
    }
    for (const match of lineText.matchAll(MARKDOWN_IMAGE_RE)) {
      push(match[2], 'markdown-image', line);
    }
    for (const match of lineText.matchAll(FULLWIDTH_DOMAIN_RE)) {
      const normalized = normalizeFullwidth(match[0]);
      if (normalized.includes('.') && !normalized.startsWith('.')) {
        push(match[0], 'fullwidth-domain', line, normalized);
      }
    }
    const stripped = lineText.replace(FULLWIDTH_DOMAIN_RE, ' ');
    for (const match of stripped.matchAll(ASCII_DOMAIN_RE)) {
      push(match[0], 'ascii-domain', line, match[0].toUpperCase());
    }
  });
  return links;
}

export function countDomainOccurrences(text: string): Record<string, number> {
  const domains: Record<string, number> = {};
  const normalized = normalizeFullwidth(text);
  const domainRe = /\b(?:WWW\.)?[A-Z0-9-]+\.[A-Z]{2,}(?:\.[A-Z]{2,})?\b/gi;
  for (const match of normalized.matchAll(domainRe)) {
    const domain = match[0].toUpperCase().replace(/^WWW\./, '');
    domains[domain] = (domains[domain] ?? 0) + 1;
  }
  return Object.fromEntries(
    Object.entries(domains).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])),
  );
}

export function extractMetadata(text: string): Metadata {
  const lines = text.split(/\r\n|\n|\r/);
  const heading = lines.find((line) => /<h1[^>]*>/i.test(line));
  const title = heading
    ? heading.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim() || null
    : null;
  const updateLine = lines.find((line) => /更新时间[：:]/.test(line));
  const updateTimeMatch = updateLine?.match(/更新时间[：:]\s*(\d{4}-\d{2}-\d{2}(?:\s+\d{2}:\d{2}:\d{2})?)/);
  const authorMatch = updateLine?.match(/更新时间[：:]\s*\d{4}-\d{2}-\d{2}(?:\s+\d{2}:\d{2}:\d{2})?\s+(\S+)/);
  const digestHeader =
    lines.find((line) => /AI Builders Digest/i.test(line))?.trim() ?? null;
  return {
    title,
    updateTime: updateTimeMatch?.[1] ?? null,
    updateAuthorToken: authorMatch?.[1] ?? null,
    digestHeader,
    digestEntries: (text.match(/原标题[：:]/g) ?? []).length,
    promotionalKeywordEntries: (text.match(/✅网[：:]/g) ?? []).length,
    externalImages: (text.match(/!\[[^\]]*\]\([^)]+\)/g) ?? []).length,
  };
}

export function detectSections(text: string): SectionRange[] {
  const lines = text.split(/\r\n|\n|\r/);
  const findStart = (predicate: (line: string) => boolean) =>
    lines.findIndex(predicate) + 1;
  const promoStart = findStart((line) => /✅网[：:]/.test(line));
  const digestStart = findStart((line) => /AI Builders Digest/i.test(line));
  const sections: SectionRange[] = [];
  if (promoStart > 0) {
    sections.push({ name: 'promotional-banner', startLine: 1, endLine: promoStart - 1 });
    sections.push({
      name: 'keyword-list',
      startLine: promoStart,
      endLine: digestStart > 0 ? digestStart - 1 : lines.length,
    });
  } else {
    sections.push({
      name: 'narrative',
      startLine: 1,
      endLine: digestStart > 0 ? digestStart - 1 : lines.length,
    });
  }
  if (digestStart > 0) {
    sections.push({ name: 'digest-feed', startLine: digestStart, endLine: lines.length });
  }
  return sections;
}

function collectIssues(
  text: string,
  inventory: FileInventory,
  links: LinkReference[],
  metadata: Metadata,
): Issue[] {
  const issues: Issue[] = [];
  const lines = text.split(/\r\n|\n|\r/);
  const add = (code: string, severity: IssueSeverity, message: string, examples: string[], count?: number) => {
    issues.push({
      code,
      severity,
      message,
      count: count ?? examples.length,
      examples: examples.slice(0, 5),
    });
  };

  if (inventory.encoding.lineEnding === 'CRLF') {
    add('ENCODING_CRLF', 'info', 'Document uses Windows CRLF line endings', ['CRLF'], inventory.encoding.crlfCount);
  }
  if (inventory.encoding.hasNullBytes || !inventory.encoding.validUtf8) {
    add('ENCODING_INVALID', 'error', 'Document contains invalid UTF-8 or NUL bytes', [
      `validUtf8=${inventory.encoding.validUtf8}, hasNullBytes=${inventory.encoding.hasNullBytes}`,
    ]);
  }
  const fullwidth = links.filter((l) => l.kind === 'fullwidth-domain').map((l) => l.raw);
  if (fullwidth.length) {
    add('LINK_FULLWIDTH_DOMAIN', 'warning', 'Domains encoded with fullwidth characters require NFKC normalization', fullwidth);
  }
  const bare = links.filter((l) => l.kind === 'ascii-domain').map((l) => l.raw);
  if (bare.length) {
    add('LINK_ASCII_BARE', 'warning', 'Bare WWW domains are not explicit hyperlinks', bare);
  }
  const nestedHeading = lines.filter((line) => /<strong>\s*<h[1-6]\b/i.test(line));
  if (nestedHeading.length) {
    add('HTML_NESTED_HEADING', 'warning', 'Block-level heading nested inside inline <strong>', nestedHeading);
  }
  const badImageAlt = lines.filter((line) => /!\[\{[^\]]*\}\]\(/.test(line));
  if (badImageAlt.length) {
    add('IMAGE_ALT_BRACES', 'info', 'Image alt text wrapped in curly braces', badImageAlt);
  }
  const missingUrl = lines.filter((line) => /原文链接[：:]\s*$/.test(line));
  if (missingUrl.length) {
    add('STRUCTURE_EMPTY_LINK', 'warning', 'Digest entry has an empty source link field', missingUrl);
  }
  if (metadata.digestHeader && /(\d{4}-\d{2}-\d{2})\1/.test(metadata.digestHeader)) {
    add('METADATA_DUPLICATE_DATE', 'warning', 'Digest header repeats the date string', [metadata.digestHeader]);
  }
  const promoBanner = (text.match(/01彩票安卓版版下载✅/g) ?? []).length;
  if (promoBanner > 1) {
    add('STRUCTURE_DUPLICATE_PROMO', 'info', 'Promotional banner repeated in document', [
      `occurrences=${promoBanner}`,
    ]);
  }
  if (/✅网[：:]/.test(text) && /AI Builders Digest/i.test(text)) {
    add('STRUCTURE_MIXED_TOPICS', 'warning', 'Gambling promotion and unrelated news digest share one document', [
      'keyword-list + digest-feed',
    ]);
  }
  return issues;
}

export function analyzeDocument(path: string, bytes: Uint8Array): AnalysisReport {
  const inventory = buildInventory(path, bytes);
  const body = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  const text = inventory.encoding.hasBom ? body.slice(1) : body;
  const links = extractLinks(text);
  const metadata = extractMetadata(text);
  return {
    inventory,
    metadata,
    sections: detectSections(text),
    domains: countDomainOccurrences(text),
    links,
    issues: collectIssues(text, inventory, links, metadata),
  };
}

export function analyzeFile(path: string): AnalysisReport {
  return analyzeDocument(path, readFileSync(path));
}
