/** Read-only verification of generated derived artifacts against the byte-exact archive. */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { generateArtifacts, type GeneratedArtifacts } from '../migrate.ts';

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
  /entrypoints[\\/]verify\.(ts|mjs|js)$/.test(process.argv[1].replace(/\\/g, '/'));

if (isDirectRun) {
  const errors = verifyArtifacts(generateArtifacts());
  if (errors.length) {
    process.stderr.write(`Artifact verification failed:\n${errors.join('\n')}\n`);
    process.exitCode = 1;
  } else {
    process.stdout.write('All derived artifacts match generated output.\n');
  }
}
