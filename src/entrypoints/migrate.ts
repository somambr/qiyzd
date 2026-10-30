/** Artifact generation / verification entrypoint (`--check` for read-only verification). */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { QiyzdError } from '../core/errors/index.ts';
import { toPosixPath } from '../core/loader/index.ts';
import { generateArtifacts, type GeneratedArtifacts } from '../migrate.ts';
import { verifyArtifacts } from './verify.ts';

export function writeFiles(artifacts: GeneratedArtifacts, root = process.cwd()): string[] {
  const written: string[] = [];
  for (const file of artifacts.files) {
    const target = resolve(root, file.path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, file.content, { encoding: 'utf8', flag: 'w' });
    written.push(toPosixPath(file.path));
  }
  return written;
}

export { verifyArtifacts };

function main(): void {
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
    return;
  }
  const written = writeFiles(artifacts);
  process.stdout.write(`Generated ${written.length} derived artifacts:\n${written.join('\n')}\n`);
}

const isDirectRun =
  process.argv[1] !== undefined &&
  /entrypoints[\\/]migrate\.(ts|mjs|js)$/.test(process.argv[1].replace(/\\/g, '/'));

if (isDirectRun) {
  try {
    main();
  } catch (error) {
    process.stderr.write(
      `${QiyzdError.is(error) ? `[${error.code}] ` : ''}${error instanceof Error ? error.message : String(error)}\n`,
    );
    process.exitCode = 1;
  }
}
