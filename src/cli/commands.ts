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

