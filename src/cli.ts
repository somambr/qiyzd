import { existsSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { analyzeFile, DocumentAnalysisError } from './analyzer.ts';
import type { AnalysisReport } from './types.ts';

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

export class CliUsageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CliUsageError';
  }
}

