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

export type ContentDocumentType = 'content-index' | 'migration-map';

export type ContentCategory =
  | 'legacy-announcement'
  | 'legacy-keyword-list'
  | 'legacy-digest-feed';

export type DateSource = 'document-update-time' | 'digest-header' | 'filename';

export interface ContentArchiveReference {
  path: string;
  sha256: string;
  bytes: number;
  characters: number;
  lines: number;
  encoding: 'utf-8';
  lineEnding: 'CRLF';
  bom: false;
  baselineSchemaVersion: number;
}

export interface FrontMatter {
  id: string;
  title: string;
  date: string;
  source: string;
  sourceSha256: string;
  encoding: 'utf-8';
  lineEnding: 'LF';
  defangedLinks: boolean;
  [key: string]: string | number | boolean | string[] | undefined;
}

export interface NormalizedLink {
  raw: string;
  normalized: string;
  kind: LinkKind;
  line: number;
  defanged: true;
}

export interface KeywordItem {
  keyword: string;
  domain: string;
  defanged: string;
  line: number;
}

export interface DigestItem {
  id: string;
  title: string;
  summary: string;
  source: string;
  sourceUrl: string | null;
  line: number;
}

export interface MigrationRecord {
  entryId: string;
  legacyPath: string;
  legacySections: string[];
  legacyLines: { startLine: number; endLine: number }[];
  strategy: 'extract-and-defang' | 'normalize-list' | 'normalize-digest';
  ruleIds: string[];
  preservedOriginal: true;
}

export interface ContentEntry {
  id: string;
  title: string;
  normalizedTitle: string;
  date: string;
  dateSource: DateSource;
  source: string;
  sourcePath: string;
  sourceSha256: string;
  sourceLines: { startLine: number; endLine: number };
  category: ContentCategory;
  status: 'archived-normalized';
  path: string;
  encoding: 'utf-8';
  lineEnding: 'LF';
  bom: false;
  frontMatter: FrontMatter;
  links: NormalizedLink[];
  keywords: KeywordItem[];
  digestItems: DigestItem[];
  tags: string[];
  migration: MigrationRecord;
}

export interface ContentIndexSummary {
  entryCount: number;
  normalizedLinkCount: number;
  keywordCount: number;
  digestItemCount: number;
  unresolvedSourceLinks: number;
}

export interface ContentIndex {
  documentType: 'content-index';
  schemaVersion: 2;
  generatedAt: string;
  encoding: 'utf-8';
  lineEnding: 'LF';
  bom: false;
  sourceArchive: ContentArchiveReference;
  entries: ContentEntry[];
  summary: ContentIndexSummary;
}

export interface MigrationMap {
  documentType: 'migration-map';
  schemaVersion: 2;
  generatedAt: string;
  sourceArchive: ContentArchiveReference;
  transformations: { id: string; description: string }[];
  fieldMappings: { target: string; source: string; rule: string }[];
  mappings: MigrationRecord[];
  sectionMappings: {
    name: string;
    startLine: number;
    endLine: number;
    targetId: string;
  }[];
  verification: {
    archiveUnmodified: true;
    sha256MatchesBaseline: true;
    derivedArtifactsOnly: true;
  };
}

export type ContentDocument = ContentIndex | MigrationMap;

/** Declarative configuration for the deterministic content build pipeline. */
export interface PipelineConfig {
  version: 1;
  schemaPath: string;
  baselinePath: string;
  archivePath: string;
  contentDir: string;
  outputDir: string;
  include: string[];
  exclude: string[];
  generatedAt: string;
  strict: boolean;
  limits: {
    maxDocumentBytes: number;
    maxFiles: number;
    maxErrors: number;
  };
}

export type DiagnosticSeverity = 'error' | 'warning';

export interface Diagnostic {
  path: string;
  line: number;
  code: string;
  severity: DiagnosticSeverity;
  message: string;
}

export interface IndexedFile {
  path: string;
  kind: 'markdown' | 'json';
  bytes: number;
  sha256: string;
  id: string | null;
  title: string | null;
  date: string | null;
  category: string | null;
  errors: number;
  warnings: number;
}

export interface ContentCatalog {
  documentType: 'content-catalog';
  schemaVersion: 1;
  generatedAt: string;
  contentDir: string;
  fileCount: number;
  errorCount: number;
  warningCount: number;
  files: IndexedFile[];
}

export interface PipelineArtifact {
  path: string;
  content: string;
  sha256: string;
}

export interface PipelineResult {
  ok: boolean;
  code: number;
  generatedAt: string;
  diagnostics: Diagnostic[];
  catalog: ContentCatalog;
  artifacts: PipelineArtifact[];
}
