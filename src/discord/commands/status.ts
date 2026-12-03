import { SlashCommandBuilder } from 'discord.js';

import { buildStatusEmbed } from '../embeds';
import type { CommandDefinition } from './types';

/** `/status` - public server snapshot. */
export const statusCommand: CommandDefinition = {
  data: new SlashCommandBuilder()
    .setName('status')
    .setDescription('Pokazuje aktualny status serwera Minecraft'),
  adminOnly: false,
  async execute(interaction, ctx) {
    await interaction.reply({
      embeds: [buildStatusEmbed(ctx.state.get())],
      allowedMentions: { parse: [] },
    });
  },
};
