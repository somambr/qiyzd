/**
 * CLI entrypoint: argument parsing and command dispatch over core modules.
 */

import { resolve } from 'node:path';
import { analyzeFile, DocumentAnalysisError } from './analyzer.ts';
import { CliUsageError, describeError, QiyzdError } from './core/errors/index.ts';
import { loadBytes } from './core/loader/index.ts';
import { renderReport as coreRenderReport } from './core/renderer/index.ts';
import type { AnalysisReport } from './types.ts';

export { CliUsageError } from './core/errors/index.ts';
export { formatTextReport, renderReport as coreRenderReport } from './core/renderer/index.ts';

export interface CliOptions {
  input: string;
  format: 'json' | 'text';
  strict: boolean;
}

export function parseArgs(args: string[]): CliOptions {
  let input: string | null = null;
  let format: 'json' | 'text' = 'text';
  let strict = false;

  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === '--json' || arg === '-j') {
      format = 'json';
    } else if (arg === '--text') {
      format = 'text';
    } else if (arg === '--strict') {
      strict = true;
    } else if (arg === '--help' || arg === '-h') {
      throw new CliUsageError('help');
    } else if (arg.startsWith('-')) {
      throw new CliUsageError(`Unknown option: ${arg}`);
    } else if (input === null) {
      input = arg;
    } else {
      throw new CliUsageError(`Unexpected argument: ${arg}`);
    }
  }

  if (input === null) {
    throw new CliUsageError('Missing input file path');
  }
  return { input, format, strict };
}

export function renderReport(report: AnalysisReport, options: CliOptions): string {
  return coreRenderReport(report, options.format);
}

export const USAGE = 'Usage: node src/cli.ts <file> [--json|--text] [--strict]\n';

export function runCli(args: string[]): { code: number; stdout: string; stderr: string } {
  try {
    const options = parseArgs(args);
    if (options.input === '--help') {
      return {
        code: 0,
        stdout: 'Usage: node src/cli.ts <file> [--json|--text] [--strict]\n',
        stderr: '',
      };
    }
    const path = resolve(options.input);
    if (!existsSync(path)) {
      return { code: 2, stdout: '', stderr: `Input file not found: ${path}\n` };
    }
    if (!statSync(path).isFile()) {
      return { code: 2, stdout: '', stderr: `Input path is not a file: ${path}\n` };
    }
    const report = analyzeFile(path);
    const stdout = renderReport(report, options);
    if (options.strict && report.issues.some((i) => i.severity === 'error')) {
      return { code: 1, stdout, stderr: 'Strict mode: error-level issues found\n' };
    }
    return { code: 0, stdout, stderr: '' };
  } catch (error) {
    if (error instanceof CliUsageError) {
      if (error.message === 'help') {
        return {
          code: 0,
          stdout: 'Usage: node src/cli.ts <file> [--json|--text] [--strict]\n',
          stderr: '',
        };
      }
      return { code: 2, stdout: '', stderr: `${error.message}\n` };
    }
    if (error instanceof DocumentAnalysisError) {
      return { code: 1, stdout: '', stderr: `${error.message}\n` };
    }
    return {
      code: 1,
      stdout: '',
      stderr: `Unexpected failure: ${error instanceof Error ? error.message : String(error)}\n`,
    };
  }
}

const isDirectRun =
  process.argv[1] !== undefined &&
  /cli\.(ts|mjs|js)$/.test(process.argv[1].replace(/\\/g, '/'));

if (isDirectRun) {
  const result = runCli(process.argv.slice(2));
  if (result.stdout) process.stdout.write(result.stdout);
  if (result.stderr) process.stderr.write(result.stderr);
  process.exitCode = result.code;
}
