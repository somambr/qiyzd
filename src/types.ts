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

export interface FileInventory {
  path: string;
  bytes: number;
  characters: number;
  lines: number;
  nonEmptyLines: number;
  sha256: string;
  encoding: EncodingInfo;
}

export interface Issue {
  code: string;
  severity: IssueSeverity;
  message: string;
  count: number;
  examples: string[];
}

export interface LinkReference {
  raw: string;
  normalized: string;
  kind: LinkKind;
  line: number;
}

export interface Metadata {
  title: string | null;
  updateTime: string | null;
  updateAuthorToken: string | null;
  digestHeader: string | null;
  digestEntries: number;
  promotionalKeywordEntries: number;
  externalImages: number;
}

export interface SectionRange {
  name: string;
  startLine: number;
  endLine: number;
}

export interface AnalysisReport {
  inventory: FileInventory;
  metadata: Metadata;
  sections: SectionRange[];
  domains: Record<string, number>;
  links: LinkReference[];
  issues: Issue[];
}

export interface BaselineConfig {
  schemaVersion: number;
  recordedAt: string;
  milestone: string;
  preservation: {
    policy: string;
    originalPath: string;
    archivedPath: string;
    sha256: string;
    bytes: number;
    characters: number;
    lines: number;
    nonEmptyLines: number;
    encoding: string;
    bom: boolean;
    lineEnding: LineEnding;
    crlfCount: number;
    lfCount: number;
    nullBytes: number;
  };
  metadata: Metadata;
  sections: SectionRange[];
  knownDomains: Record<string, string>;
  issueCounts: Record<string, number>;
  notes: string[];
}
