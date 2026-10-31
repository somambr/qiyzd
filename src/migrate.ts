/**
 * Derived artifact generation and verification.
 * Delegates loading/parsing/validation/rendering to `src/core/`.
 */

import { DEFAULT_ARCHIVE_PATH, DEFAULT_GENERATED_AT } from './core/constants.ts';
import { ContentMigrationError, describeError, QiyzdError } from './core/errors/index.ts';
import { loadBytes, toPosixPath } from './core/loader/index.ts';
import { buildGeneratedFile, renderEntryMarkdown, renderJsonFile } from './core/renderer/index.ts';
import { assertLfUtf8NoBom } from './core/validator/index.ts';
import { migrateLegacyDocument, parseContentDocument } from './content.ts';
import type { ContentEntry, ContentIndex, MigrationMap } from './types.ts';

export { GENERATED_AT } from './core/constants.ts';
export {
  renderEntryMarkdown,
  renderFrontMatter,
  formatTextReport,
  renderReport,
  type GeneratedFile,
} from './core/renderer/index.ts';

export const LEGACY_ARCHIVE = DEFAULT_ARCHIVE_PATH;

export interface GeneratedArtifacts {
  files: GeneratedFile[];
  index: ContentIndex;
  migrationMap: MigrationMap;
}

export function generateArtifacts(options?: {
  archivePath?: string;
  generatedAt?: string;
}): GeneratedArtifacts {
  const archivePath = options?.archivePath ?? DEFAULT_ARCHIVE_PATH;
  const generatedAt = options?.generatedAt ?? DEFAULT_GENERATED_AT;
  const { index, migrationMap, entries } = migrateLegacyDocument({
    archivePath,
    generatedAt,
  });
  const sourceText = new TextDecoder('utf-8', { fatal: false }).decode(loadBytes(archivePath).bytes);
  const files: GeneratedFile[] = entries.map((entry: ContentEntry) => {
    const content = renderEntryMarkdown(entry, sourceText);
    assertLfUtf8NoBom(content, entry.path);
    return buildGeneratedFile(toPosixPath(entry.path), content);
  });
  files.push(renderJsonFile('content/index.json', index));
  files.push(renderJsonFile('content/migration-map.json', migrationMap));
  for (const jsonFile of files.slice(-2)) {
    const parsed = parseContentDocument(jsonFile.content);
    if (parsed.documentType !== (jsonFile.path === 'content/index.json' ? 'content-index' : 'migration-map')) {
      throw new ContentMigrationError(`Document type mismatch in ${jsonFile.path}`, {
        code: 'VALIDATION_FAILED',
        details: { path: jsonFile.path },
      });
    }
  }
  return { files, index, migrationMap };
}
