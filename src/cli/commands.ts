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

function formatResult(result: PipelineResult, options: CommandOptions, config: PipelineConfig): string {
  if (options.json) {
    return JSON.stringify(
      {
        ok: result.ok,
        command: options.command,
        generatedAt: result.generatedAt,
        catalog: result.catalog,
        diagnostics: result.diagnostics,
        artifacts: options.command === 'index' || options.command === 'build'
          ? result.artifacts.map((f) => ({ path: f.path, sha256: f.sha256, bytes: Buffer.byteLength(f.content, 'utf8') }))
          : [],
      },
      null,
      2,
    ) + '\n';
  }
  const lines: string[] = [];
  if (options.command === 'validate') {
    lines.push(formatDiagnostics(result.diagnostics, config.limits.maxErrors));
    lines.push(`Checked ${result.catalog.fileCount} file(s) in ${config.contentDir}.`);
  } else if (options.command === 'index') {
    lines.push(`Catalog: ${config.outputDir}/catalog.json (${result.catalog.fileCount} file(s))`);
    lines.push(formatDiagnostics(result.diagnostics, config.limits.maxErrors));
  } else {
    lines.push(`Build ${result.ok ? 'succeeded' : 'blocked'}: ${result.catalog.fileCount} file(s) indexed.`);
    lines.push(formatDiagnostics(result.diagnostics, config.limits.maxErrors));
  }
  return lines.join('\n') + '\n';
}

export function runCommand(args: string[]): CommandResult {
  try {
    const options = parseCommandArgs(args);
    if (options.command === 'help') {
      return { code: EXIT_CODE.OK, stdout: PIPELINE_USAGE, stderr: '' };
    }
    const config = loadRepoConfig(options.configPath, { root: options.root });
    const result = runPipeline({
      config,
      root: options.root,
      withDerivedArtifacts: options.withDerivedArtifacts,
    });
    let stdout = formatResult(result, options, config);
    if (result.ok && (options.command === 'index' || options.command === 'build')) {
      const written = writePipelineArtifacts(result, { root: options.root, config });
      if (!options.json) {
        stdout += `Wrote ${written.length} artifact(s):\n${written.map((p) => `  ${p}`).join('\n')}\n`;
      }
    }
    if (!result.ok) {
      return {
        code: result.code,
        stdout,
        stderr: `[PIPELINE_BLOCKED] Content validation failed; build output not written.\n`,
      };
    }
    return { code: EXIT_CODE.OK, stdout, stderr: '' };
  } catch (error) {
    if (QiyzdError.is(error) && error.code === 'CLI_HELP') {
      return { code: EXIT_CODE.OK, stdout: PIPELINE_USAGE, stderr: '' };
    }
    return {
      code: QiyzdError.is(error) && error.code === 'CLI_USAGE' ? EXIT_CODE.USAGE : EXIT_CODE.FAILURE,
      stdout: '',
      stderr: `${formatError(error)}\n`,
    };
  }
}
