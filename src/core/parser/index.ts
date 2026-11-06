/**
 * Parsing boundary: pure functions over bytes/strings.
 * No filesystem access and no document-shape validation live here.
 */

import { createHash } from 'node:crypto';
import { ALLOWED_LINK_PROTOCOLS, BLOCKED_LINK_PROTOCOLS, MAX_DOCUMENT_BYTES } from '../constants.ts';
import { DocumentAnalysisError, ParserError } from '../errors/index.ts';
import type {
  EncodingInfo,
  FileInventory,
  LinkKind,
  LinkReference,
  Metadata,
  SectionRange,
} from '../../types.ts';

const FULLWIDTH_DIGIT_START = 0xff10;
const FULLWIDTH_DIGIT_END = 0xff19;
const FULLWIDTH_UPPER_START = 0xff21;
const FULLWIDTH_UPPER_END = 0xff3a;
const FULLWIDTH_LOWER_START = 0xff41;
const FULLWIDTH_LOWER_END = 0xff5a;
const FULLWIDTH_DOT = 0xff0e;

const FULLWIDTH_DOMAIN_RE = /[０-９Ａ-Ｚａ-ｚ．]{4,}/g;
const ASCII_DOMAIN_RE = /\b(?:WWW\.)[A-Z0-9.-]+\.[A-Z]{2,}\b/gi;
const HTTP_URL_RE = /https?:\/\/[^\s<>()\[\]]+/gi;
const MARKDOWN_IMAGE_RE = /!\[([^\]]*)\]\(([^)]+)\)/g;

export function splitLines(text: string): string[] {
  return text.split(/\r\n|\n|\r/);
}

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
  if (bytes.length === 0) {
    throw new DocumentAnalysisError('EMPTY_FILE', 'Document is empty');
  }
  if (bytes.length > MAX_DOCUMENT_BYTES) {
    throw new DocumentAnalysisError('FILE_TOO_LARGE', `Document exceeds maximum size of ${MAX_DOCUMENT_BYTES} bytes`, {
      details: { bytes: bytes.length, maxBytes: MAX_DOCUMENT_BYTES },
    });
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
  const encoding = analyzeEncoding(bytes);
  const text = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  const body = encoding.hasBom ? text.slice(1) : text;
  const lines = splitLines(body);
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

export function extractLinks(text: string): LinkReference[] {
  const lines = splitLines(text);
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

export function validateLinkTarget(raw: string, label = 'link'): string {
  if (typeof raw !== 'string' || raw.trim().length === 0) {
    throw new ParserError('BAD_LINK', `${label} target must not be empty`);
  }
  const ascii = normalizeFullwidth(raw).normalize('NFC').trim();
  if (ascii.length > 2048) {
    throw new ParserError('BAD_LINK', `${label} target exceeds 2048 characters`, {
      details: { length: ascii.length },
    });
  }
  if (/[\s<>"'`\\]/.test(ascii)) {
    throw new ParserError('BAD_LINK', `${label} target contains forbidden characters: ${raw}`, {
      details: { raw },
    });
  }
  const schemeMatch = ascii.match(/^([a-z][a-z0-9+.-]*):/i);
  if (schemeMatch) {
    const scheme = schemeMatch[1].toLowerCase();
    if (!ALLOWED_LINK_PROTOCOLS.includes(scheme as (typeof ALLOWED_LINK_PROTOCOLS)[number])) {
      const code = (BLOCKED_LINK_PROTOCOLS as readonly string[]).includes(scheme)
        ? 'UNSAFE_PROTOCOL'
        : 'BAD_LINK';
      throw new ParserError(code, `Disallowed ${label} protocol "${scheme}": ${raw}`, {
        details: { scheme, raw },
      });
    }
    const rest = ascii.slice(schemeMatch[0].length);
    if (!rest.startsWith('//')) {
      throw new ParserError('BAD_LINK', `Malformed ${label} URL (expected scheme followed by //): ${raw}`, {
        details: { raw },
      });
    }
    const authority = rest.slice(2).split(/[/?#]/, 1)[0];
    if (!authority) {
      throw new ParserError('BAD_LINK', `${label} URL is missing a host: ${raw}`, {
        details: { raw },
      });
    }
    if (/[^\w.-]/.test(authority.replace(/^[^@]*@/, ''))) {
      throw new ParserError('BAD_LINK', `${label} URL has an invalid authority: ${raw}`, {
        details: { raw },
      });
    }
    if (/^(?:javascript|data|vbscript|file):/i.test(authority)) {
      throw new ParserError('UNSAFE_PROTOCOL', `Unsafe protocol embedded in ${label}: ${raw}`, {
        details: { raw },
      });
    }
  }
  return ascii;
}

export function extractMetadata(text: string): Metadata {
  const lines = splitLines(text);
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
  const lines = splitLines(text);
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

export function normalizeDate(raw: string): string {
  const match = raw.match(/(\d{4})-(\d{2})-(\d{2})/);
  if (!match) {
    throw new ParserError('INVALID_DATE', `Unable to extract ISO date from: ${raw}`);
  }
  const date = `${match[1]}-${match[2]}-${match[3]}`;
  const parsed = new Date(`${date}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) {
    throw new ParserError('INVALID_DATE', `Invalid calendar date: ${date}`);
  }
  return date;
}

export function defangHost(raw: string): string {
  const ascii = normalizeFullwidth(raw).toLowerCase().trim();
  const withoutScheme = ascii.replace(/^https?:\/\//, '');
  const host = withoutScheme.split(/[/?#]/, 1)[0].replace(/^www\./, '').replace(/[.:]+$/, '');
  if (!/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(host)) {
    throw new ParserError('INVALID_HOST', `Unable to defang host: ${raw}`);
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
    throw new ParserError('EMPTY_TITLE', 'Title normalization produced an empty string');
  }
  return withoutLinks;
}

export function normalizeSource(raw: string): string {
  return normalizeFullwidth(raw).normalize('NFC').replace(/\s+/g, ' ').trim();
}
