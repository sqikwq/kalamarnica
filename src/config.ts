import { z } from 'zod';

/**
 * Parses a boolean environment variable.
 * Only the literal strings "true" / "false" (case-insensitive) are accepted;
 * anything else is reported as invalid rather than silently coerced.
 */
const booleanFromEnv = (defaultValue: boolean) =>
  z
    .string()
    .optional()
    .transform((raw, ctx) => {
      if (raw === undefined || raw === '') {
        return defaultValue;
      }
      const normalized = raw.trim().toLowerCase();
      if (normalized === 'true') {
        return true;
      }
      if (normalized === 'false') {
        return false;
      }
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `expected "true" or "false", got "${raw}"`,
      });
      return z.NEVER;
    });

/** Parses an integer environment variable with a default. */
const intFromEnv = (defaultValue: number, min = 0) =>
  z
    .string()
    .optional()
    .transform((raw, ctx) => {
      if (raw === undefined || raw === '') {
        return defaultValue;
      }
      const parsed = Number(raw);
      if (!Number.isInteger(parsed) || parsed < min) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `expected an integer >= ${min}, got "${raw}"`,
        });
        return z.NEVER;
      }
      return parsed;
    });

/** Non-empty, trimmed string used for required identifiers/tokens. */
const requiredString = (label: string) =>
  z
    .string({ error: `${label} is required` })
    .trim()
    .min(1, `${label} must not be empty`);

/** Optional identifier: empty string becomes undefined. */
const optionalString = z
  .string()
  .optional()
  .transform((raw) => {
    if (raw === undefined) {
      return undefined;
    }
    const trimmed = raw.trim();
    return trimmed === '' ? undefined : trimmed;
  });

/** Optional URL, validated only when present. */
const optionalUrl = z
  .string()
  .optional()
  .transform((raw, ctx) => {
    if (raw === undefined || raw.trim() === '') {
      return undefined;
    }
    const trimmed = raw.trim();
    try {
      new URL(trimmed.replace('{player}', 'player'));
    } catch {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `expected a valid URL, got "${trimmed}"`,
      });
      return z.NEVER;
    }
    return trimmed;
  });

const logLevel = z.enum(['trace', 'debug', 'info', 'warn', 'error', 'fatal', 'silent']);

const configSchema = z.object({
  DISCORD_TOKEN: requiredString('DISCORD_TOKEN'),
  DISCORD_GUILD_ID: requiredString('DISCORD_GUILD_ID'),
  EXAROTON_TOKEN: requiredString('EXAROTON_TOKEN'),
  EXAROTON_SERVER_ID: requiredString('EXAROTON_SERVER_ID'),
  CHAT_CHANNEL_ID: requiredString('CHAT_CHANNEL_ID'),
  ADMIN_ROLE_ID: requiredString('ADMIN_ROLE_ID'),

  START_CHANNEL_ID: optionalString,
  CONSOLE_CHANNEL_ID: optionalString,
  AUDIT_CHANNEL_ID: optionalString,
  FEED_CHANNEL_ID: optionalString,

  HEALTH_PORT: intFromEnv(8080, 1),
  LOG_LEVEL: z.string().optional().transform((raw, ctx) => {
    if (raw === undefined || raw.trim() === '') {
      return 'info' as const;
    }
    const parsed = logLevel.safeParse(raw.trim().toLowerCase());
    if (!parsed.success) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `expected one of ${logLevel.options.join(', ')}, got "${raw}"`,
      });
      return z.NEVER;
    }
    return parsed.data;
  }),
  MC_PREFIX: z
    .string()
    .optional()
    .transform((raw) => {
      const value = raw?.trim();
      return value === undefined || value === '' ? '[Discord]' : value;
    }),
  AVATAR_URL_TEMPLATE: z
    .string()
    .optional()
    .transform((raw) => {
      const value = raw?.trim();
      return value === undefined || value === ''
        ? 'https://mc-heads.net/avatar/{player}/64'
        : value;
    }),
  HEALTHCHECKS_URL: optionalUrl,
  CONSOLE_RELAY: booleanFromEnv(true),
  EVENT_FEED: booleanFromEnv(true),
  MAX_QUEUE_SIZE: intFromEnv(100, 1),
});

export type AppConfig = z.infer<typeof configSchema>;

/**
 * Error thrown when the environment does not satisfy the configuration
 * contract. Carries a per-variable list of problems for readable output.
 */
export class ConfigError extends Error {
  public readonly issues: string[];

  constructor(issues: string[]) {
    super(
      `Invalid configuration:\n${issues.map((issue) => `  - ${issue}`).join('\n')}`,
    );
    this.name = 'ConfigError';
    this.issues = issues;
  }
}

/**
 * Loads and validates configuration from the given environment.
 * Throws a single aggregated {@link ConfigError} listing every problem.
 */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const result = configSchema.safeParse(env);
  if (!result.success) {
    const issues = result.error.issues.map((issue) => {
      const path = issue.path.join('.');
      return path ? `${path}: ${issue.message}` : issue.message;
    });
    throw new ConfigError(issues);
  }
  return result.data;
}
