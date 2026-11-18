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

