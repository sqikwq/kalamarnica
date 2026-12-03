import { SlashCommandBuilder } from 'discord.js';

import { recordAudit } from '../audit';
import { describeError, type CommandDefinition } from './types';

/** Minecraft (Java Edition) username format. */
export const PLAYER_NAME_PATTERN = /^[A-Za-z0-9_]{1,16}$/;

/** Validates a Minecraft username before it is sent to exaroton. */
export function isValidPlayerName(name: string): boolean {
  return PLAYER_NAME_PATTERN.test(name);
}

type WhitelistAction = 'add' | 'remove';

/** Soft budget for the rendered whitelist, leaving room for the prefix. */
const MAX_LIST_LENGTH = 1_500;

/**
 * Renders a comma separated player list, truncating it to
 * {@link MAX_LIST_LENGTH} characters and appending the omitted count.
 */
export function formatPlayerList(players: string[]): string {
  if (players.length === 0) {
    return '—';
  }

  const full = players.join(', ');
  if (full.length <= MAX_LIST_LENGTH) {
    return full;
  }

  const kept: string[] = [];
  let length = 0;
  for (const player of players) {
    const addition = (kept.length > 0 ? 2 : 0) + player.length;
    if (length + addition > MAX_LIST_LENGTH) {
      break;
    }
    kept.push(player);
    length += addition;
  }

  const omitted = players.length - kept.length;
  return `${kept.join(', ')}… i ${omitted} więcej`;
}

/** `/whitelist` - add or remove a player from the server whitelist. */
export const whitelistCommand: CommandDefinition = {
  data: new SlashCommandBuilder()
    .setName('whitelist')
    .setDescription('Zarządza whitelistą serwera Minecraft')
    .addStringOption((option) =>
      option
        .setName('akcja')
        .setDescription('Dodaj lub usuń gracza')
        .setRequired(true)
        .addChoices(
          { name: 'add', value: 'add' },
          { name: 'remove', value: 'remove' },
        ),
    )
    .addStringOption((option) =>
      option
        .setName('nick')
        .setDescription('Nick gracza (1-16 znaków: litery, cyfry, _)')
        .setRequired(true),
    ),
  adminOnly: true,
  async execute(interaction, ctx) {
    await interaction.deferReply({ ephemeral: true });

    const action = interaction.options.getString('akcja', true);
    const nick = interaction.options.getString('nick', true).trim();
    const args = `akcja=${action}, nick=${nick}`;

    if (action !== 'add' && action !== 'remove') {
      await interaction.editReply({
        content: 'Nieprawidłowa akcja. Dozwolone wartości: add, remove.',
        allowedMentions: { parse: [] },
      });
      await recordAudit(
        ctx.audit,
        interaction,
        '/whitelist',
        args,
        false,
        'Nieprawidłowa akcja',
      );
      return;
    }

    if (!isValidPlayerName(nick)) {
      await interaction.editReply({
        content:
          'Nieprawidłowy nick. Dozwolone są litery, cyfry i `_` (1-16 znaków).',
        allowedMentions: { parse: [] },
      });
      await recordAudit(
        ctx.audit,
        interaction,
        '/whitelist',
        args,
        false,
        'Nieprawidłowy nick',
      );
      return;
    }

    try {
      const list =
        (action as WhitelistAction) === 'add'
          ? await ctx.rest.addPlayers('whitelist', [nick])
          : await ctx.rest.removePlayers('whitelist', [nick]);

      const verb = action === 'add' ? 'Dodano' : 'Usunięto';
      const players = formatPlayerList(list);
      await interaction.editReply({
        content: `${verb} \`${nick}\` do whitelisty.\nWhitelist (${list.length}): ${players}`,
        allowedMentions: { parse: [] },
      });
      await recordAudit(
        ctx.audit,
        interaction,
        '/whitelist',
        args,
        true,
        `${verb} ${nick}`,
      );
    } catch (error) {
      ctx.logger.error({ err: error }, 'failed to update whitelist');
      await interaction.editReply({
        content:
          'Nie udało się zaktualizować whitelisty. Sprawdź token API i spróbuj ponownie.',
        allowedMentions: { parse: [] },
      });
      await recordAudit(
        ctx.audit,
        interaction,
        '/whitelist',
        args,
        false,
        describeError(error),
      );
    }
  },
};
