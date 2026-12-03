import { SlashCommandBuilder } from 'discord.js';

import { buildPlayersEmbed } from '../embeds';
import type { CommandDefinition } from './types';

/** `/gracze` - lists players currently online. */
export const playersCommand: CommandDefinition = {
  data: new SlashCommandBuilder()
    .setName('gracze')
    .setDescription('Lista graczy online na serwerze Minecraft'),
  adminOnly: false,
  async execute(interaction, ctx) {
    const info = ctx.state.get().info;

    if (!info || info.status !== 1) {
      await interaction.reply({
        content: 'Serwer jest offline.',
        allowedMentions: { parse: [] },
      });
      return;
    }

    await interaction.reply({
      embeds: [
        buildPlayersEmbed(info.players.list, info.players.max),
      ],
      allowedMentions: { parse: [] },
    });
  },
};
