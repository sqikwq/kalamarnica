import { SlashCommandBuilder } from 'discord.js';

import { recordAudit } from '../audit';
import {
  describeError,
  type CommandContext,
  type CommandDefinition,
  type CommandInteraction,
} from './types';

/** Fetches the exaroton account credits, tolerating API failures. */
async function fetchCredits(ctx: CommandContext): Promise<number | undefined> {
  try {
    const account = await ctx.rest.getAccount();
    return account.credits;
  } catch (error) {
    ctx.logger.warn({ err: error }, 'failed to fetch exaroton account');
    return undefined;
  }
}

function creditsSuffix(credits: number | undefined): string {
  return credits === undefined ? '' : ` Saldo kredytów: **${credits}**.`;
}

/**
 * Shared handler for `/start` and the `mc:start` panel button.
 * Both surfaces are subject to the same global 60 second cooldown.
 */
export async function executeStart(
  interaction: CommandInteraction,
  ctx: CommandContext,
): Promise<void> {
  await interaction.deferReply({ ephemeral: true });

  const status = ctx.state.get().info?.status;
  const credits = await fetchCredits(ctx);

  if (status === 1) {
    await interaction.editReply({
      content: `Serwer jest już online.${creditsSuffix(credits)}`,
      allowedMentions: { parse: [] },
    });
    await recordAudit(
      ctx.audit,
      interaction,
      '/start',
      undefined,
      true,
      'Serwer już online',
    );
    return;
  }

  const cooldown = ctx.startCooldown.tryAcquire();
  if (!cooldown.ok) {
    const seconds = Math.ceil(cooldown.remainingMs / 1000);
    await interaction.editReply({
      content: `Odczekaj jeszcze ${seconds} s przed ponownym uruchomieniem.`,
      allowedMentions: { parse: [] },
    });
    await recordAudit(
      ctx.audit,
      interaction,
      '/start',
      undefined,
      false,
      `Cooldown: ${seconds} s`,
    );
    return;
  }

  try {
    await ctx.rest.startServer();
    await interaction.editReply({
      content: `Uruchamiam serwer…${creditsSuffix(credits)}`,
      allowedMentions: { parse: [] },
    });
    await recordAudit(
      ctx.audit,
      interaction,
      '/start',
      undefined,
      true,
      'Uruchamianie',
    );
  } catch (error) {
    // A failed start must not keep the global cooldown busy for 60 seconds.
    ctx.startCooldown.release();
    ctx.logger.error({ err: error }, 'failed to start server');
    await interaction.editReply({
      content:
        'Nie udało się uruchomić serwera. Spróbuj ponownie później.',
      allowedMentions: { parse: [] },
    });
    await recordAudit(
      ctx.audit,
      interaction,
      '/start',
      undefined,
      false,
      describeError(error),
    );
  }
}

/** `/start` - admin command that starts the server. */
export const startCommand: CommandDefinition = {
  data: new SlashCommandBuilder()
    .setName('start')
    .setDescription('Uruchamia serwer Minecraft'),
  adminOnly: true,
  execute: executeStart,
};
