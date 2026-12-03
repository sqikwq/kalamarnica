import type { Client } from 'discord.js';
import type { Logger } from 'pino';

import { creditsCommand } from './credits';
import { logCommand } from './log';
import { panelCommand } from './panel';
import { playersCommand } from './players';
import { sayCommand } from './say';
import { startCommand } from './start';
import { statusCommand } from './status';
import { stopCommand } from './stop';
import type { CommandDefinition } from './types';
import { whitelistCommand } from './whitelist';

/** Every command exposed by the bot, in registration order. */
export const commands: readonly CommandDefinition[] = [
  statusCommand,
  playersCommand,
  startCommand,
  stopCommand,
  whitelistCommand,
  sayCommand,
  logCommand,
  creditsCommand,
  panelCommand,
];

const byName = new Map<string, CommandDefinition>(
  commands.map((command) => [command.data.name, command]),
);

/** Looks up a command handler by its slash-command name. */
export function getCommand(name: string): CommandDefinition | undefined {
  return byName.get(name);
}

/** Serialized command payloads accepted by `guild.commands.set`. */
export function commandData(): ReturnType<CommandDefinition['data']['toJSON']>[] {
  return commands.map((command) => command.data.toJSON());
}

/**
 * Registers the commands as guild-scoped commands, which take effect
 * immediately (global commands can take up to an hour to propagate).
 */
export async function registerCommands(
  client: Client,
  guildId: string,
  logger: Pick<Logger, 'info' | 'error'>,
): Promise<void> {
  const guild = await client.guilds.fetch(guildId);
  await guild.commands.set(commandData());
  logger.info(
    { count: commands.length, guildId },
    'guild slash commands registered',
  );
}

export { START_BUTTON_ID } from './panel';
