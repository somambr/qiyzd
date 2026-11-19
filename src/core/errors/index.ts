/**
 * Unified error model for all core modules.
 *
 * Every error raised by the loader, parser, validator, renderer or migration
 * pipeline derives from {@link QiyzdError} and carries a stable machine-readable
 * `code`, an optional `details` bag and the underlying `cause`.
 */

export type ErrorCode =
  | 'FILE_NOT_FOUND'
  | 'NOT_A_FILE'
  | 'FILE_TOO_LARGE'
  | 'EMPTY_FILE'
  | 'PATH_OUT_OF_BOUNDS'
  | 'IO_ERROR'
  | 'INVALID_ENCODING'
  | 'CHECKSUM_MISMATCH'
  | 'SCHEMA_LOAD_FAILED'
  | 'SCHEMA_INVALID'
  | 'CONFIG_LOAD_FAILED'
  | 'CONFIG_INVALID'
  | 'CONTENT_INVALID'
  | 'INDEX_FAILED'
  | 'PIPELINE_BLOCKED'
  | 'PARSE_FAILED'
  | 'INVALID_DATE'
  | 'INVALID_HOST'
  | 'EMPTY_TITLE'
  | 'MISSING_METADATA'
  | 'UNSAFE_PROTOCOL'
  | 'BAD_LINK'
  | 'VALIDATION_FAILED'
  | 'RENDER_FAILED'
  | 'CLI_HELP'
  | 'CLI_USAGE'
  | 'UNEXPECTED';

/** Exit codes for CLI and entrypoint failure policy. */
export const EXIT_CODE = {
  OK: 0,
  FAILURE: 1,
  USAGE: 2,
} as const;

export interface ErrorOptions {
  cause?: unknown;
  details?: Record<string, unknown>;
}

export class QiyzdError extends Error {
  readonly code: ErrorCode;
  readonly details: Record<string, unknown> | undefined;

  constructor(code: ErrorCode, message: string, options: ErrorOptions = {}) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = new.target.name;
    this.code = code;
    this.details = options.details;
  }

  toJSON(): { name: string; code: ErrorCode; message: string; details: Record<string, unknown> | null } {
    return {
      name: this.name,
      code: this.code,
      message: this.message,
      details: this.details ?? null,
    };
  }

  static is(error: unknown): error is QiyzdError {
    return error instanceof QiyzdError;
  }
}

/** Raised when reading a file, schema or baseline fails. */
export class LoaderError extends QiyzdError {}

/** Raised when tokenizing or normalizing source Markdown/JSON fails. */
export class ParserError extends QiyzdError {}

/** Raised when a document or artifact violates its contract. */
export class ValidationError extends QiyzdError {
  readonly errors: string[];

  constructor(message: string, errors: string[] = [], options: ErrorOptions = {}) {
    super(options.code ?? 'VALIDATION_FAILED', message, options);
    this.errors = errors;
  }
}

/** Raised when generating Markdown, JSON or CLI text output fails. */
export class RendererError extends QiyzdError {}

/** Raised for invalid CLI arguments; `help` requests are encoded with code `CLI_HELP`. */
export class CliUsageError extends QiyzdError {
  constructor(message: string) {
    super(message === 'help' ? 'CLI_HELP' : 'CLI_USAGE', message);
  }
}

/** Compatibility subclass for analyzer-level parse failures. */
export class DocumentAnalysisError extends ParserError {}

/** Compatibility subclass for content migration failures. */
export class ContentMigrationError extends QiyzdError {
  constructor(
    message: string,
    options: ErrorOptions & { code?: ErrorCode } = {},
  ) {
    super(options.code ?? 'VALIDATION_FAILED', message, options);
  }
}

/** Compatibility subclass for JSON Schema / content document errors. */
export class ContentSchemaError extends ValidationError {
  constructor(message: string, errors: string[] = [], options: ErrorOptions = {}) {
    super(message, errors, { ...options, code: options.code ?? 'SCHEMA_INVALID' });
  }
}

/** Raised when repository configuration cannot be loaded or is invalid. */
export class ConfigError extends QiyzdError {
  constructor(message: string, code: 'CONFIG_LOAD_FAILED' | 'CONFIG_INVALID' = 'CONFIG_INVALID', options: ErrorOptions = {}) {
    super(code, message, options);
  }
}

/** Raised when a pipeline stage blocks on invalid content or failed verification. */
export class PipelineError extends QiyzdError {
  constructor(message: string, code: 'CONTENT_INVALID' | 'INDEX_FAILED' | 'PIPELINE_BLOCKED' = 'PIPELINE_BLOCKED', options: ErrorOptions = {}) {
    super(code, message, options);
  }
}

export function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Format any failure consistently, preserving its machine-readable code. */
export function formatError(error: unknown): string {
  if (QiyzdError.is(error)) {
    return `[${error.code}] ${error.message}`;
  }
  return `[UNEXPECTED] ${describeError(error)}`;
}

/** Map an error to the process exit code: help=0, usage=2, all failures=1. */
export function exitCodeForError(error: unknown): number {
  if (QiyzdError.is(error)) {
    if (error.code === 'CLI_HELP') return EXIT_CODE.OK;
    if (error.code === 'CLI_USAGE') return EXIT_CODE.USAGE;
  }
  return EXIT_CODE.FAILURE;
}

/** Normalize an unknown thrown value into a QiyzdError without losing information. */
export function toQiyzdError(error: unknown, code: ErrorCode = 'UNEXPECTED'): QiyzdError {
  if (QiyzdError.is(error)) return error;
  return new QiyzdError(code, describeError(error), { cause: error });
}
