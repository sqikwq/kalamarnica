import { SlashCommandBuilder } from 'discord.js';

import { recordAudit } from '../audit';
import { describeError, type CommandDefinition } from './types';

/** `/kredyty` - shows the remaining exaroton credits. */
export const creditsCommand: CommandDefinition = {
  data: new SlashCommandBuilder()
    .setName('kredyty')
    .setDescription('Pokazuje saldo kredytów exaroton'),
  adminOnly: true,
  async execute(interaction, ctx) {
    await interaction.deferReply({ ephemeral: true });

    try {
      const account = await ctx.rest.getAccount();
      await interaction.editReply({
        content: `Saldo kredytów: **${account.credits}**.`,
        allowedMentions: { parse: [] },
      });
      await recordAudit(
        ctx.audit,
        interaction,
        '/kredyty',
        undefined,
        true,
        `${account.credits}`,
      );
    } catch (error) {
      ctx.logger.error({ err: error }, 'failed to fetch account credits');
      await interaction.editReply({
        content: 'Nie udało się pobrać salda kredytów.',
        allowedMentions: { parse: [] },
      });
      await recordAudit(
        ctx.audit,
        interaction,
        '/kredyty',
        undefined,
        false,
        describeError(error),
      );
    }
  },
};
