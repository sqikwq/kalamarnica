import pino from 'pino';

/**
 * Sensitive field paths that must never appear in logs.
 * Covers plain objects, arbitrary nesting (`*.authorization`) and the
 * typical fetch/request header shapes.
 */
const REDACT_PATHS = [
  'EXAROTON_TOKEN',
  'DISCORD_TOKEN',
  'authorization',
  'Authorization',
  '*.authorization',
  '*.Authorization',
  'headers.authorization',
  'headers.Authorization',
  '*.headers.authorization',
  '*.headers.Authorization',
  'req.headers.authorization',
  'res.headers.authorization',
];

/** Allowed log levels mirroring the config contract. */
export type LogLevel =
  | 'trace'
  | 'debug'
  | 'info'
  | 'warn'
  | 'error'
  | 'fatal'
  | 'silent';

/**
 * Creates a pino logger instance with secret redaction enabled.
 * Exposed for tests or scoped child loggers.
 */
export function createLogger(level: LogLevel = 'info'): pino.Logger {
  return pino({
    level,
    redact: {
      paths: REDACT_PATHS,
      censor: '[REDACTED]',
    },
    base: { service: 'kalamarnica' },
    timestamp: pino.stdTimeFunctions.isoTime,
  });
}

/**
 * Shared application logger. Reads `LOG_LEVEL` directly (instead of the full
 * config) so that importing the logger never fails when unrelated required
 * variables are missing.
 */
export const logger: pino.Logger = createLogger(
  (process.env.LOG_LEVEL as LogLevel | undefined) ?? 'info',
);
