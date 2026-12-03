import { EmbedBuilder } from 'discord.js';

import type { ServerSnapshot, ServerStatusCode } from '../types';
import type { AuditEntry } from './audit';

/** Discord field values are capped at 1024 chars; keep a safe margin. */
const MAX_FIELD_VALUE = 1_000;
/** Embed descriptions are capped at 4096 chars. */
const MAX_DESCRIPTION = 4_000;

/** Clips text to `max` UTF-16 code units without splitting a surrogate pair. */
function clip(text: string, max = MAX_FIELD_VALUE): string {
  if (text.length <= max) {
    return text;
  }
  let sliced = text.slice(0, max - 1);
  const last = sliced.charCodeAt(sliced.length - 1);
  if (last >= 0xd800 && last <= 0xdbff) {
    sliced = sliced.slice(0, -1);
  }
  return `${sliced}…`;
}

/** Discord embed colours used across the bot. */
export const COLORS = {
  online: 0x57f287,
  starting: 0xe67e22,
  offline: 0x95a5a6,
  crashed: 0xed4245,
  info: 0x5865f2,
  success: 0x57f287,
  error: 0xed4245,
} as const;

/** Polish labels for every exaroton status code. */
export const STATUS_LABELS: Record<ServerStatusCode, string> = {
  0: 'Offline',
  1: 'Online',
  2: 'Uruchamianie',
  3: 'Zatrzymywanie',
  4: 'Restartowanie',
  5: 'Zapisywanie',
  6: 'Ładowanie',
  7: 'Awaria',
  8: 'Oczekiwanie',
  9: 'Przenoszenie',
  10: 'Przygotowanie',
};

/** An event surfaced on the optional event feed channel. */
export type ServerEvent =
  | { type: 'join'; player: string }
  | { type: 'leave'; player: string }
  | { type: 'death'; player: string; cause: string }
  | { type: 'advancement'; player: string; kind: string; detail: string };

/** Maps a status code to the embed colour contract. */
export function statusColor(status?: ServerStatusCode): number {
  switch (status) {
    case 1:
      return COLORS.online;
    case 2:
    case 6:
    case 8:
    case 10:
      return COLORS.starting;
    case 7:
      return COLORS.crashed;
    default:
      return COLORS.offline;
  }
}

/** Polish label for a status code (falls back to `Nieznany`). */
export function statusLabel(status?: ServerStatusCode): string {
  if (status === undefined) {
    return 'Nieznany';
  }
  return STATUS_LABELS[status] ?? 'Nieznany';
}

function formatDecimal(value?: number, digits = 1): string {
  if (value === undefined || !Number.isFinite(value)) {
    return '—';
  }
  return value.toFixed(digits);
}

function formatTimestamp(timestamp: number): string {
  return `<t:${Math.floor(timestamp / 1000)}:T>`;
}

/** Builds the `/status` embed from the current snapshot. */
export function buildStatusEmbed(
  snapshot: Readonly<ServerSnapshot>,
): EmbedBuilder {
  const info = snapshot.info;
  const software = info?.software
    ? `${info.software.name} ${info.software.version}`.trim()
    : '—';

  return new EmbedBuilder()
    .setColor(statusColor(info?.status))
    .setTitle(info?.name ?? 'Serwer Minecraft')
    .addFields(
      { name: 'Status', value: statusLabel(info?.status), inline: true },
      {
        name: 'Gracze',
        value: `${info?.players.count ?? 0}/${info?.players.max ?? 0}`,
        inline: true,
      },
      {
        name: 'Adres',
        value: info?.address ? clip(`\`${info.address}\``) : '—',
        inline: true,
      },
      { name: 'Software', value: clip(software), inline: true },
      { name: 'TPS', value: formatDecimal(snapshot.tps), inline: true },
      { name: 'MSPT', value: formatDecimal(snapshot.mspt), inline: true },
      {
        name: 'RAM',
        value:
          snapshot.memoryPercent === undefined
            ? '—'
            : `${snapshot.memoryPercent.toFixed(1)}%`,
        inline: true,
      },
    )
    .setFooter({ text: `Aktualizacja: ${formatTimestamp(snapshot.updatedAt)}` });
}

/** Builds the `/gracze` embed listing online players. */
export function buildPlayersEmbed(
  players: string[],
  max: number,
): EmbedBuilder {
  return new EmbedBuilder()
    .setColor(COLORS.online)
    .setTitle(`Gracze online (${players.length}/${max})`)
    .setDescription(
      clip(
        players.length > 0
          ? players.map((player) => `• ${player}`).join('\n')
          : 'Brak graczy online.',
        MAX_DESCRIPTION,
      ),
    );
}

/** Builds an embed for join/leave/death/advancement events. */
export function buildEventEmbed(event: ServerEvent): EmbedBuilder {
  switch (event.type) {
    case 'join':
      return new EmbedBuilder()
        .setColor(COLORS.online)
        .setTitle('➕ Dołączył')
        .setDescription(`**${event.player}** dołączył do gry.`);
    case 'leave':
      return new EmbedBuilder()
        .setColor(COLORS.offline)
        .setTitle('➖ Wyszedł')
        .setDescription(`**${event.player}** opuścił grę.`);
    case 'death':
      return new EmbedBuilder()
        .setColor(COLORS.crashed)
        .setTitle('💀 Zginął')
        .setDescription(
          clip(`**${event.player}** — ${event.cause}`, MAX_DESCRIPTION),
        );
    case 'advancement':
      return new EmbedBuilder()
        .setColor(COLORS.info)
        .setTitle(`🏆 ${event.kind}`)
        .setDescription(
          clip(
            `**${event.player}** — \`${event.detail}\``,
            MAX_DESCRIPTION,
          ),
        );
  }
}

/** Builds the audit embed posted to `AUDIT_CHANNEL_ID`. */
export function buildAuditEmbed(entry: AuditEntry): EmbedBuilder {
  return new EmbedBuilder()
    .setColor(entry.ok ? COLORS.success : COLORS.error)
    .setTitle('Audyt')
    .addFields(
      {
        name: 'Użytkownik',
        value: clip(`${entry.userTag} (\`${entry.userId}\`)`),
      },
      { name: 'Komenda', value: clip(entry.command), inline: true },
      {
        name: 'Argumenty',
        value:
          entry.args && entry.args.length > 0 ? clip(entry.args) : '—',
        inline: true,
      },
      {
        name: 'Wynik',
        value: clip(
          `${entry.ok ? 'Sukces' : 'Błąd'}${
            entry.result ? ` — ${entry.result}` : ''
          }`,
        ),
      },
    )
    .setTimestamp(entry.timestamp ?? Date.now());
}

/** Builds the persistent `/panel` embed. */
export function buildPanelEmbed(): EmbedBuilder {
  return new EmbedBuilder()
    .setColor(COLORS.info)
    .setTitle('Serwer Minecraft')
    .setDescription(
      'Kliknij **▶️ Uruchom serwer**, aby uruchomić serwer Minecraft.\nUruchomienie może potrwać kilkadziesiąt sekund.',
    )
    .setFooter({ text: 'Kalamarnica' });
}
