import { SlashCommandBuilder } from 'discord.js';

import { buildSayCommand } from '../../minecraft/tellraw';
import { recordAudit } from '../audit';
import {
  describeError,
  type CommandDefinition,
} from './types';

/** Upper bound on how long `/say` waits for its queue task to finish. */
const QUEUE_TIMEOUT_MS = 10_000;

/** `/say` - broadcasts an admin message to the Minecraft chat. */
export const sayCommand: CommandDefinition = {
  data: new SlashCommandBuilder()
    .setName('say')
    .setDescription('Wysyła wiadomość na czat serwera Minecraft')
    .addStringOption((option) =>
      option
        .setName('tekst')
        .setDescription('Treść wiadomości')
        .setRequired(true)
        .setMaxLength(256),
    ),
  adminOnly: true,
  async execute(interaction, ctx) {
    await interaction.deferReply({ ephemeral: true });

    const text = interaction.options.getString('tekst', true);

    try {
      const command = buildSayCommand(text);
      let sendError: unknown = undefined;
      const queued = ctx.queue.enqueue(async () => {
        try {
          await ctx.rest.executeCommand(command);
        } catch (error) {
          sendError = error;
        }
      });

      if (!queued) {
        await interaction.editReply({
          content:
            'Kolejka jest pełna. Spróbuj ponownie za chwilę.',
          allowedMentions: { parse: [] },
        });
        await recordAudit(
          ctx.audit,
          interaction,
          '/say',
          text,
          false,
          'Kolejka pełna',
        );
        return;
      }

      const outcome = await new Promise<'done' | 'timeout'>((resolve) => {
        const timer = setTimeout(() => resolve('timeout'), QUEUE_TIMEOUT_MS);
        timer.unref?.();
        void ctx.queue.whenIdle().then(() => {
          clearTimeout(timer);
          resolve('done');
        });
      });

      if (outcome === 'timeout') {
        await interaction.editReply({
          content:
            'Dodano do kolejki — wiadomość zostanie wysłana, gdy kolejka będzie wolna.',
          allowedMentions: { parse: [] },
        });
        await recordAudit(
          ctx.audit,
          interaction,
          '/say',
          text,
          true,
          'Dodano do kolejki',
        );
        return;
      }

      if (sendError !== undefined) {
        await interaction.editReply({
          content: 'Nie udało się wysłać wiadomości.',
          allowedMentions: { parse: [] },
        });
        await recordAudit(
          ctx.audit,
          interaction,
          '/say',
          text,
          false,
          describeError(sendError),
        );
        return;
      }

      await interaction.editReply({
        content: 'Wysłano wiadomość do gry.',
        allowedMentions: { parse: [] },
      });
      await recordAudit(
        ctx.audit,
        interaction,
        '/say',
        text,
        true,
        'Wysłano',
      );
    } catch (error) {
      ctx.logger.error({ err: error }, 'failed to broadcast say command');
      await interaction.editReply({
        content: 'Nie udało się wysłać wiadomości.',
        allowedMentions: { parse: [] },
      });
      await recordAudit(
        ctx.audit,
        interaction,
        '/say',
        text,
        false,
        describeError(error),
      );
    }
  },
};
