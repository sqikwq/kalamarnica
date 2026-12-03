import { ChannelType, type Client } from 'discord.js';
import type { Logger } from 'pino';

import type { CommandInteraction } from './commands/types';
import { buildAuditEmbed } from './embeds';

/** Single audited administrative action. */
export interface AuditEntry {
  userId: string;
  userTag: string;
  /** Command or action name, e.g. `/start` or `mc:start`. */
  command: string;
  /** Human readable arguments, if any. */
  args?: string;
  ok: boolean;
  /** Short outcome description or error message. */
  result?: string;
  timestamp?: number;
}

/** Sink for audit entries. Implementations must never throw. */
export interface AuditLogger {
  log(entry: AuditEntry): Promise<void>;
}

export interface AuditLoggerOptions {
  client: Client;
  /** Audit channel id; when unset auditing is disabled. */
  channelId?: string;
  logger: Pick<Logger, 'warn' | 'error'>;
}

/**
 * Creates an audit logger that posts embeds to the configured channel.
 * Failures are logged and swallowed so they can never break a command.
 */
export function createAuditLogger(options: AuditLoggerOptions): AuditLogger {
  return {
    async log(entry) {
      if (!options.channelId) {
        return;
      }

      try {
        const channel = await options.client.channels.fetch(options.channelId);
        if (
          !channel ||
          (channel.type !== ChannelType.GuildText &&
            channel.type !== ChannelType.GuildAnnouncement)
        ) {
          options.logger.warn(
            { channelId: options.channelId },
            'audit channel is not a text channel',
          );
          return;
        }

        await channel.send({
          embeds: [buildAuditEmbed(entry)],
          allowedMentions: { parse: [] },
        });
      } catch (error) {
        options.logger.error({ err: error }, 'failed to send audit entry');
      }
    },
  };
}

/** Convenience wrapper that fills user metadata from an interaction. */
export async function recordAudit(
  audit: AuditLogger,
  interaction: CommandInteraction,
  command: string,
  args: string | undefined,
  ok: boolean,
  result?: string,
): Promise<void> {
  await audit.log({
    userId: interaction.user.id,
    userTag: interaction.user.tag,
    command,
    args,
    ok,
    result,
    timestamp: Date.now(),
  });
}
