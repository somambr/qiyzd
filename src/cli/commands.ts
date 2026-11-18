/**
 * Command dispatch for the configuration-driven CLI.
 * Pure over its inputs: returns stdout/stderr/exit code without touching process globals.
 */

import { resolve } from 'node:path';
import { DEFAULT_CONFIG_PATH } from '../core/config/index.ts';
import { EXIT_CODE, formatError, QiyzdError } from '../core/errors/index.ts';
import { loadRepoConfig } from '../core/config/index.ts';
import { formatDiagnostics, runPipeline, writePipelineArtifacts } from '../pipeline/index.ts';
import type { PipelineConfig, PipelineResult } from '../types.ts';

export type CommandName = 'validate' | 'index' | 'build' | 'help';

export interface CommandOptions {
  command: CommandName;
  configPath: string;
  root?: string;
  json: boolean;
  withDerivedArtifacts: boolean;
}

export interface CommandResult {
  code: number;
  stdout: string;
  stderr: string;
}

export const PIPELINE_USAGE = [
  'Usage: node src/cli/entry.ts <validate|index|build> [--config <path>] [--json] [--derived]',
  '',
  'Commands:',
  '  validate  Batch-validate all selected content files and report diagnostics',
  '  index     Build the deterministic content catalog (dist/catalog.json)',
  '  build     Validate, generate the catalog and write deterministic build output',
  '',
  'Options:',
  `  --config <path>  Repository config path (default: ${DEFAULT_CONFIG_PATH})`,
  '  --json           Emit machine-readable JSON output',
  '  --derived        Include derived migration artifacts in the build output',
  '  --help, -h       Show this help text',
  '',
].join('\n');

export function parseCommandArgs(args: string[]): CommandOptions {
  let command: CommandName | null = null;
  let configPath = DEFAULT_CONFIG_PATH;
  let root: string | undefined;
  let json = false;
  let withDerivedArtifacts = false;

  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === '--help' || arg === '-h') {
      command = 'help';
    } else if (arg === '--json' || arg === '-j') {
      json = true;
    } else if (arg === '--derived') {
      withDerivedArtifacts = true;
    } else if (arg === '--config' || arg === '-c') {
      const value = args[i + 1];
      if (value === undefined || value.startsWith('-')) {
        throw new QiyzdError('CLI_USAGE', `Option ${arg} requires a path argument`);
      }
      configPath = value;
      i += 1;
    } else if (arg === '--root') {
      const value = args[i + 1];
      if (value === undefined || value.startsWith('-')) {
        throw new QiyzdError('CLI_USAGE', 'Option --root requires a path argument');
      }
      root = resolve(value);
      i += 1;
    } else if (arg.startsWith('-')) {
      throw new QiyzdError('CLI_USAGE', `Unknown option: ${arg}`);
    } else if (command === null) {
      if (arg === 'validate' || arg === 'index' || arg === 'build') {
        command = arg;
      } else {
        throw new QiyzdError('CLI_USAGE', `Unknown command: ${arg}`);
      }
    } else {
      throw new QiyzdError('CLI_USAGE', `Unexpected argument: ${arg}`);
    }
  }
  if (command === null) {
    throw new QiyzdError('CLI_USAGE', 'Missing command (validate|index|build)');
  }
  return { command, configPath, root, json, withDerivedArtifacts };
}

