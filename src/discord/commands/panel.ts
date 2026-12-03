import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  SlashCommandBuilder,
} from 'discord.js';

import { recordAudit } from '../audit';
import { buildPanelEmbed } from '../embeds';
import { describeError, type CommandDefinition } from './types';

/** Shared id for the "start server" button shown on the panel. */
export const START_BUTTON_ID = 'mc:start';

/** `/panel` - posts the persistent start-server panel. */
export const panelCommand: CommandDefinition = {
  data: new SlashCommandBuilder()
    .setName('panel')
    .setDescription('Wysyła panel z przyciskiem uruchamiania serwera'),
  adminOnly: true,
  async execute(interaction, ctx) {
    await interaction.deferReply({ ephemeral: true });

    const channelId =
      ctx.config.START_CHANNEL_ID ?? interaction.channelId;

    try {
      const channel = await ctx.client.channels.fetch(channelId);
      if (
        !channel ||
        (channel.type !== ChannelType.GuildText &&
          channel.type !== ChannelType.GuildAnnouncement)
      ) {
        await interaction.editReply({
          content: 'Nie znaleziono kanału tekstowego dla panelu.',
          allowedMentions: { parse: [] },
        });
        await recordAudit(
          ctx.audit,
          interaction,
          '/panel',
          `channel=${channelId}`,
          false,
          'Nieprawidłowy kanał',
        );
        return;
      }

      const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId(START_BUTTON_ID)
          .setLabel('▶️ Uruchom serwer')
          .setStyle(ButtonStyle.Success),
      );

      await channel.send({
        embeds: [buildPanelEmbed()],
        components: [row],
        allowedMentions: { parse: [] },
      });

      await interaction.editReply({
        content: `Panel został wysłany na <#${channelId}>.`,
        allowedMentions: { parse: [] },
      });
      await recordAudit(
        ctx.audit,
        interaction,
        '/panel',
        `channel=${channelId}`,
        true,
        'Wysłano panel',
      );
    } catch (error) {
      ctx.logger.error({ err: error }, 'failed to send server panel');
      await interaction.editReply({
        content: 'Nie udało się wysłać panelu.',
        allowedMentions: { parse: [] },
      });
      await recordAudit(
        ctx.audit,
        interaction,
        '/panel',
        `channel=${channelId}`,
        false,
        describeError(error),
      );
    }
  },
};
