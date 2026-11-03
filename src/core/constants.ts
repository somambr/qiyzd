/** Shared limits and defaults used across core modules. */

export const MAX_DOCUMENT_BYTES = 5 * 1024 * 1024;

export const DEFAULT_SCHEMA_PATH = 'config/content-schema.json';
export const DEFAULT_BASELINE_PATH = 'config/baseline.json';
export const DEFAULT_ARCHIVE_PATH = 'archive/legacy/2026玩家公告：01彩票安卓版版下载-国汇财经.md';
export const DEFAULT_GENERATED_AT = '2026-10-28T00:00:00Z';
export const GENERATED_AT = DEFAULT_GENERATED_AT;

/** Only explicit HTTP(S) URLs are permitted during link normalization. */
export const ALLOWED_LINK_PROTOCOLS = ['http', 'https'] as const;

/** Protocol schemes that must never be accepted from legacy content. */
export const BLOCKED_LINK_PROTOCOLS = [
  'javascript',
  'data',
  'vbscript',
  'file',
  'blob',
  'ftp',
  'about',
] as const;
