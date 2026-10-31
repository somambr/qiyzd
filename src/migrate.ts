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
    if (content.includes('\r')) {
      throw new ContentMigrationError(`Generated ${entry.path} contains CR characters`);
    }
    return {
      path: toPosixPath(entry.path),
      content,
      sha256: createHash('sha256').update(content, 'utf8').digest('hex'),
    };
  });
  files.push({
    path: 'content/index.json',
    content: JSON.stringify(index, null, 2) + '\n',
    sha256: createHash('sha256').update(JSON.stringify(index, null, 2) + '\n', 'utf8').digest('hex'),
  });
  files.push({
    path: 'content/migration-map.json',
    content: JSON.stringify(migrationMap, null, 2) + '\n',
    sha256: createHash('sha256').update(JSON.stringify(migrationMap, null, 2) + '\n', 'utf8').digest('hex'),
  });
  for (const jsonFile of files.slice(-2)) {
    const parsed = parseContentDocument(jsonFile.content);
    if (parsed.documentType !== (jsonFile.path === 'content/index.json' ? 'content-index' : 'migration-map')) {
      throw new ContentMigrationError(`Document type mismatch in ${jsonFile.path}`);
    }
  }
  return { files, index, migrationMap };
}

export function writeArtifacts(artifacts: GeneratedArtifacts, root = process.cwd()): string[] {
  const written: string[] = [];
  for (const file of artifacts.files) {
    const target = resolve(root, file.path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, file.content, { encoding: 'utf8', flag: 'w' });
    written.push(toPosixPath(file.path));
  }
  return written;
}

export function verifyArtifacts(artifacts: GeneratedArtifacts, root = process.cwd()): string[] {
  const errors: string[] = [];
  for (const file of artifacts.files) {
    const target = resolve(root, file.path);
    let actual: string;
    try {
      actual = readFileSync(target, 'utf8');
    } catch (error) {
      errors.push(`${file.path}: missing (${error instanceof Error ? error.message : String(error)})`);
      continue;
    }
    if (actual !== file.content) {
      errors.push(`${file.path}: content differs from generated output`);
    }
    if (actual.includes('\r') || actual.charCodeAt(0) === 0xfeff) {
      errors.push(`${file.path}: encoding violation (CR or BOM)`);
    }
  }
  return errors;
}

const isDirectRun =
  process.argv[1] !== undefined &&
  /migrate\.(ts|mjs|js)$/.test(process.argv[1].replace(/\\/g, '/'));

if (isDirectRun) {
  const checkOnly = process.argv.includes('--check');
  const artifacts = generateArtifacts();
  if (checkOnly) {
    const errors = verifyArtifacts(artifacts);
    if (errors.length) {
      process.stderr.write(`Artifact verification failed:\n${errors.join('\n')}\n`);
      process.exitCode = 1;
    } else {
      process.stdout.write(`Verified ${artifacts.files.length} derived artifacts.\n`);
    }
  } else {
    const written = writeArtifacts(artifacts);
    process.stdout.write(`Generated ${written.length} derived artifacts:\n${written.join('\n')}\n`);
  }
}
