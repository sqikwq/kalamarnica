import type {
  ButtonInteraction,
  ChatInputCommandInteraction,
  Client,
  SharedSlashCommand,
} from 'discord.js';
import type { Logger } from 'pino';

import type { RateLimitedQueue } from '../../bridge/queue';
import type { AppConfig } from '../../config';
import type { ExarotonRest } from '../../exaroton/rest';
import type { ServerState } from '../../state';
import type { AuditLogger } from '../audit';

/** Any interaction a command handler may receive. */
export type CommandInteraction =
  | ChatInputCommandInteraction
  | ButtonInteraction;

/** Dependencies shared by every command handler. */
export interface CommandContext {
  config: AppConfig;
  rest: ExarotonRest;
  queue: RateLimitedQueue;
  state: ServerState;
  logger: Logger;
  audit: AuditLogger;
  client: Client;
  /** Global cooldown guarding server startup. */
  startCooldown: Cooldown;
}

/** A slash command definition: serialized data plus its handler. */
export interface CommandDefinition {
  data: SharedSlashCommand;
  /** When true the handler is only invoked for admins. */
  adminOnly: boolean;
  execute(
    interaction: ChatInputCommandInteraction,
    ctx: CommandContext,
  ): Promise<void>;
}

/** Simple monotonic cooldown, injectable clock included for tests. */
export class Cooldown {
  private lastUsed = Number.NEGATIVE_INFINITY;

  constructor(
    private readonly durationMs: number,
    private readonly now: () => number = Date.now,
  ) {}

  /** Milliseconds left before the cooldown expires. */
  remainingMs(): number {
    return Math.max(0, this.durationMs - (this.now() - this.lastUsed));
  }

  /** Consumes a slot when available. */
  tryAcquire(): { ok: true } | { ok: false; remainingMs: number } {
    const remaining = this.remainingMs();
    if (remaining > 0) {
      return { ok: false, remainingMs: remaining };
    }
    this.lastUsed = this.now();
    return { ok: true };
  }

  /** Gives back a consumed slot, e.g. after the guarded action failed. */
  release(): void {
    this.lastUsed = this.now() - this.durationMs;
  }
}

/** Renders an unknown thrown value as a readable message. */
export function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
