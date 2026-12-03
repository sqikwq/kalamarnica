import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ComponentType,
  SlashCommandBuilder,
} from 'discord.js';

import { recordAudit } from '../audit';
import { describeError, type CommandDefinition } from './types';

const CONFIRM_ID = 'mc:stop-confirm';
const CANCEL_ID = 'mc:stop-cancel';
const CONFIRM_TIMEOUT_MS = 30_000;

/** `/stop` - admin command guarded by an explicit confirmation button. */
export const stopCommand: CommandDefinition = {
  data: new SlashCommandBuilder()
    .setName('stop')
    .setDescription('Zatrzymuje serwer Minecraft'),
  adminOnly: true,
  async execute(interaction, ctx) {
    await interaction.deferReply({ ephemeral: true });

    const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId(CONFIRM_ID)
        .setLabel('Potwierdź')
        .setStyle(ButtonStyle.Danger),
      new ButtonBuilder()
        .setCustomId(CANCEL_ID)
        .setLabel('Anuluj')
        .setStyle(ButtonStyle.Secondary),
    );

    await interaction.editReply({
      content: 'Czy na pewno zatrzymać serwer Minecraft?',
      components: [row],
      allowedMentions: { parse: [] },
    });

    try {
      const prompt = await interaction.fetchReply();
      const confirmation = await prompt.awaitMessageComponent({
        componentType: ComponentType.Button,
        time: CONFIRM_TIMEOUT_MS,
      });

      if (confirmation.customId !== CONFIRM_ID) {
        await confirmation.update({
          content: 'Anulowano.',
          components: [],
          allowedMentions: { parse: [] },
        });
        await recordAudit(
          ctx.audit,
          interaction,
          '/stop',
          undefined,
          false,
          'Anulowano',
        );
        return;
      }

      await confirmation.update({
        content: 'Zatrzymuję serwer…',
        components: [],
        allowedMentions: { parse: [] },
      });

      try {
        await ctx.rest.stopServer();
        await confirmation.editReply({
          content: 'Zatrzymuję serwer…',
          allowedMentions: { parse: [] },
        });
        await recordAudit(
          ctx.audit,
          interaction,
          '/stop',
          undefined,
          true,
          'Zatrzymywanie',
        );
      } catch (error) {
        ctx.logger.error({ err: error }, 'failed to stop server');
        await confirmation.editReply({
          content: 'Nie udało się zatrzymać serwera.',
          allowedMentions: { parse: [] },
        });
        await recordAudit(
          ctx.audit,
          interaction,
          '/stop',
          undefined,
          false,
          describeError(error),
        );
      }
    } catch {
      await interaction
        .editReply({
          content: 'Operacja anulowana (timeout).',
          components: [],
          allowedMentions: { parse: [] },
        })
        .catch(() => undefined);
      await recordAudit(
        ctx.audit,
        interaction,
        '/stop',
        undefined,
        false,
        'Timeout',
      );
    }
  },
};
