export type IssueSeverity = 'info' | 'warning' | 'error';

export type LineEnding = 'CRLF' | 'LF' | 'MIXED' | 'NONE';

export type LinkKind =
  | 'http-url'
  | 'fullwidth-domain'
  | 'ascii-domain'
  | 'markdown-image';

export interface EncodingInfo {
  encoding: 'utf-8';
  validUtf8: boolean;
  hasBom: boolean;
  hasNullBytes: boolean;
  lineEnding: LineEnding;
  crlfCount: number;
  loneLfCount: number;
  trailingNewline: boolean;
}
