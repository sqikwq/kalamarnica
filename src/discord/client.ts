import { Client, GatewayIntentBits } from 'discord.js';

/**
 * Creates the Discord client with the minimal set of intents required:
 * - `Guilds` + `GuildMessages` to receive channel messages and interactions
 * - `MessageContent` (privileged) to read bridged chat messages
 *
 * `GuildMembers` is intentionally not requested: admin checks rely on the
 * member payload attached to interactions and on the role cache of the
 * message author, both of which are available without the privileged intent.
 */
export function createDiscordClient(): Client {
  return new Client({
    intents: [
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildMessages,
      GatewayIntentBits.MessageContent,
    ],
  });
}
