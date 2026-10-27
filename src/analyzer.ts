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
  FileInventory,
  Issue,
  IssueSeverity,
  LinkReference,
  Metadata,
} from './types.ts';

export { MAX_DOCUMENT_BYTES } from './core/constants.ts';
export { DocumentAnalysisError } from './core/errors/index.ts';
export {
  analyzeEncoding,
  buildInventory,
  countDomainOccurrences,
  detectLineEnding,
  detectSections,
  extractLinks,
  extractMetadata,
  normalizeFullwidth,
} from './core/parser/index.ts';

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
