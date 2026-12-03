import { SlashCommandBuilder } from 'discord.js';

import { recordAudit } from '../audit';
import { describeError, type CommandDefinition } from './types';

/** `/log` - shares the latest server log on mclo.gs. */
export const logCommand: CommandDefinition = {
  data: new SlashCommandBuilder()
    .setName('log')
    .setDescription('Udostępnia najnowszy log serwera na mclo.gs'),
  adminOnly: true,
  async execute(interaction, ctx) {
    await interaction.deferReply({ ephemeral: true });

    try {
      const shared = await ctx.rest.shareLog();
      await interaction.editReply({
        content: `Log serwera: ${shared.url}`,
        allowedMentions: { parse: [] },
      });
      await recordAudit(
        ctx.audit,
        interaction,
        '/log',
        undefined,
        true,
        shared.url,
      );
    } catch (error) {
      ctx.logger.error({ err: error }, 'failed to share server log');
      await interaction.editReply({
        content: 'Nie udało się udostępnić logu serwera.',
        allowedMentions: { parse: [] },
      });
      await recordAudit(
        ctx.audit,
        interaction,
        '/log',
        undefined,
        false,
        describeError(error),
      );
    }
  },
};
