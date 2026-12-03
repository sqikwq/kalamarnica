import { Events, type Client, type Interaction } from 'discord.js';

import { getCommand } from './commands';
import { executeStart } from './commands/start';
import { START_BUTTON_ID } from './commands/panel';
import type { CommandContext } from './commands/types';
import { hasAdminRole } from './permissions';

/**
 * Wires slash command and button handlers onto the Discord client.
 * Every handler is wrapped so a single failing interaction can never take
 * the process down.
 */
export function registerInteractions(
  client: Client,
  ctx: CommandContext,
): void {
  client.on(Events.InteractionCreate, (interaction) => {
    void handleInteraction(interaction, ctx);
  });
}

async function handleInteraction(
  interaction: Interaction,
  ctx: CommandContext,
): Promise<void> {
  try {
    if (interaction.isChatInputCommand()) {
      const command = getCommand(interaction.commandName);
      if (!command) {
        await interaction.reply({
          content: 'Nieznana komenda.',
          ephemeral: true,
          allowedMentions: { parse: [] },
        });
        return;
      }

      if (
        command.adminOnly &&
        !hasAdminRole(interaction.member, ctx.config.ADMIN_ROLE_ID)
      ) {
        await interaction.reply({
          content: 'Brak uprawnień',
          ephemeral: true,
          allowedMentions: { parse: [] },
        });
        return;
      }

      await command.execute(interaction, ctx);
      return;
    }

    if (
      interaction.isButton() &&
      interaction.customId === START_BUTTON_ID
    ) {
      if (!hasAdminRole(interaction.member, ctx.config.ADMIN_ROLE_ID)) {
        await interaction.reply({
          content: 'Brak uprawnień',
          ephemeral: true,
          allowedMentions: { parse: [] },
        });
        return;
      }
      await executeStart(interaction, ctx);
    }
  } catch (error) {
    ctx.logger.error({ err: error }, 'interaction handling failed');
    await sendError(interaction);
  }
}

async function sendError(interaction: Interaction): Promise<void> {
  if (!interaction.isRepliable()) {
    return;
  }

  try {
    if (interaction.deferred) {
      await interaction.editReply({
        content: 'Wystąpił błąd. Spróbuj ponownie.',
        allowedMentions: { parse: [] },
      });
      return;
    }
    if (interaction.replied) {
      await interaction.followUp({
        content: 'Wystąpił błąd. Spróbuj ponownie.',
        ephemeral: true,
        allowedMentions: { parse: [] },
      });
      return;
    }
    await interaction.reply({
      content: 'Wystąpił błąd. Spróbuj ponownie.',
      ephemeral: true,
      allowedMentions: { parse: [] },
    });
  } catch {
    // The interaction token may already be invalid; nothing else to do.
  }
}
