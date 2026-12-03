import type { Client, Message, TextChannel } from 'discord.js';
import type { Logger } from 'pino';

import type { RateLimitedQueue } from '../bridge/queue';
import type { AppConfig } from '../config';
import type { ExarotonRest } from '../exaroton/rest';
import { logger as defaultLogger } from '../logger';
import {
  parseConsoleLine,
  type ParsedLine,
} from '../minecraft/consoleParser';
import {
  buildTellrawCommand,
  MAX_CHAT_LENGTH,
  sanitizeMinecraftText,
} from '../minecraft/tellraw';
import type { ServerState } from '../state';
import { buildEventEmbed, type ServerEvent } from './embeds';
import type { MinecraftWebhook } from './webhook';

/** Console lines interesting enough to mirror into the console channel. */
export const RELAY_PATTERN = /\b(ERROR|SEVERE|WARN|Exception|crash)\b/i;

/** Messages containing this marker are also mirrored (server ready banner). */
const RELAY_READY_MARKER = 'Done (';

/** True when a console line should be relayed to `CONSOLE_CHANNEL_ID`. */
export function shouldRelayConsoleLine(text: string): boolean {
  return RELAY_PATTERN.test(text) || text.includes(RELAY_READY_MARKER);
}

/** Resolves the avatar template for a player, URL-encoding the username. */
export function buildAvatarUrl(template: string, player: string): string {
  return template.split('{player}').join(encodeURIComponent(player));
}

const MARKDOWN_ESCAPE_RE = /([\\`*_{}\[\]()#+\-.!|>~])/g;

/** Escapes Discord markdown so usernames render literally. */
export function escapeDiscordMarkdown(text: string): string {
  return text.replace(MARKDOWN_ESCAPE_RE, '\\$1');
}

/** Polish plural form for the attachment counter. */
function attachmentWord(count: number): string {
  if (count === 1) {
    return 'załącznik';
  }
  const mod10 = count % 10;
  const mod100 = count % 100;
  if (mod10 >= 2 && mod10 <= 4 && !(mod100 >= 12 && mod100 <= 14)) {
    return 'załączniki';
  }
  return 'załączników';
}

/**
 * Prepares a Discord message for delivery through Minecraft chat:
 * sanitizes formatting codes/newlines, truncates to the chat limit and
 * appends a compact attachment counter when needed.
 */
export function formatForMinecraft(
  text: string,
  attachmentCount = 0,
): string {
  const clean = sanitizeMinecraftText(text);

  if (attachmentCount <= 0) {
    return clean;
  }

  const suffix = ` [${attachmentCount} ${attachmentWord(attachmentCount)}]`;
  const budget = Math.max(0, MAX_CHAT_LENGTH - suffix.length);
  const body = clean.slice(0, budget).trimEnd();

  return (body.length > 0 ? `${body}${suffix}` : suffix.trim()).slice(
    0,
    MAX_CHAT_LENGTH,
  );
}

/** Options accepted by {@link DedupeCache}. */
export interface DedupeCacheOptions {
  /** How long an entry stays "seen", in milliseconds. */
  ttlMs?: number;
  /** Hard cap on stored entries; oldest entries are evicted first. */
  maxEntries?: number;
  /** Injectable clock for tests. */
  now?: () => number;
}

/**
 * Small TTL registry. Used by the chat bridge to remember which lines it sent
 * to Minecraft so the echoed console line can be ignored without dropping
 * legitimate repeated player messages.
 */
export class DedupeCache {
  private readonly ttlMs: number;
  private readonly maxEntries: number;
  private readonly now: () => number;
  private readonly seen = new Map<string, number>();

  constructor(options: DedupeCacheOptions = {}) {
    this.ttlMs = options.ttlMs ?? 5_000;
    this.maxEntries = options.maxEntries ?? 200;
    this.now = options.now ?? Date.now;
  }

  /**
   * Records the key and returns whether it was already seen within the TTL.
   * Duplicates do not refresh the stored timestamp.
   */
  check(key: string): boolean {
    const now = this.now();
    this.prune(now);

    const seenAt = this.seen.get(key);
    if (seenAt !== undefined && now - seenAt < this.ttlMs) {
      return true;
    }

    this.seen.set(key, now);
    this.enforceLimit();
    return false;
  }

  /** Records (or refreshes) a key in the registry. */
  record(key: string): void {
    const now = this.now();
    this.prune(now);
    this.seen.set(key, now);
    this.enforceLimit();
  }

  /**
   * Returns whether the key is present within the TTL without recording it.
   * Used for inbound checks: incoming lines must never populate the registry
   * on their own, otherwise genuine repeats would be dropped.
   */
  has(key: string): boolean {
    const now = this.now();
    this.prune(now);
    const seenAt = this.seen.get(key);
    return seenAt !== undefined && now - seenAt < this.ttlMs;
  }

  /** Number of live entries (after lazy pruning). */
  size(): number {
    this.prune(this.now());
    return this.seen.size;
  }

  private prune(now: number): void {
    for (const [key, seenAt] of this.seen) {
      if (now - seenAt >= this.ttlMs) {
        this.seen.delete(key);
      }
    }
  }

  private enforceLimit(): void {
    while (this.seen.size > this.maxEntries) {
      const oldest = this.seen.keys().next().value;
      if (oldest === undefined) {
        return;
      }
      this.seen.delete(oldest);
    }
  }
}

/** Wraps text in a fenced code block, guarding against backtick breakouts. */
export function toCodeBlock(text: string, maxLength = 1800): string {
  const clipped = text
    .slice(0, maxLength)
    .replace(/```/g, '`\u200b``');
  return `\`\`\`\n${clipped}\n\`\`\``;
}

/** Converts a parsed console event into a feed event. */
function toServerEvent(parsed: ParsedLine): ServerEvent | null {
  switch (parsed.type) {
    case 'join':
      return { type: 'join', player: parsed.player };
    case 'leave':
      return { type: 'leave', player: parsed.player };
    case 'death':
      return { type: 'death', player: parsed.player, cause: parsed.cause };
    case 'advancement':
      return {
        type: 'advancement',
        player: parsed.player,
        kind: parsed.kind,
        detail: parsed.detail,
      };
    default:
      return null;
  }
}

const OFFLINE_NOTICE =
  'Serwer jest offline — uruchom go komendą /start';
const OFFLINE_NOTICE_COOLDOWN_MS = 30_000;
const CONSOLE_MAX_LENGTH = 1800;
const DISCORD_MESSAGE_LIMIT = 2_000;
const DEDUPE_TTL_MS = 5_000;
const DEDUPE_MAX_ENTRIES = 200;

/** Dependencies required by the chat bridge. */
export interface ChatBridgeOptions {
  client: Client;
  config: AppConfig;
  rest: ExarotonRest;
  queue: RateLimitedQueue;
  state: ServerState;
  webhook: MinecraftWebhook;
  logger?: Pick<Logger, 'debug' | 'info' | 'warn' | 'error'>;
}

/** Public surface of the chat bridge. */
export interface ChatBridge {
  /** Handles a Discord message from the chat channel. */
  handleDiscordMessage(message: Message): Promise<void>;
  /** Handles a raw Minecraft console line from the websocket. */
  handleConsoleLine(line: string): Promise<void>;
}

/**
 * Creates the two-way chat bridge.
 *
 * Discord -> Minecraft goes through the rate-limited queue and a `tellraw`
 * command. Minecraft -> Discord uses a webhook so messages keep the player
 * name and skin, with a plain-message fallback if webhooks are unavailable.
 */
export function createChatBridge(options: ChatBridgeOptions): ChatBridge {
  const log = options.logger ?? defaultLogger;
  const dedupe = new DedupeCache({
    ttlMs: DEDUPE_TTL_MS,
    maxEntries: DEDUPE_MAX_ENTRIES,
  });
  const channelCache = new Map<string, TextChannel>();
  let lastOfflineNotice = 0;

  async function getTextChannel(
    channelId: string,
  ): Promise<TextChannel | null> {
    const cached = channelCache.get(channelId);
    if (cached) {
      return cached;
    }

    const channel = await options.client.channels.fetch(channelId);
    if (!channel || !channel.isTextBased() || channel.isDMBased()) {
      return null;
    }

    // Threads and announcements also expose `send`; the cast keeps the
    // helper's return type simple without losing that ability at runtime.
    const textChannel = channel as unknown as TextChannel;
    channelCache.set(channelId, textChannel);
    return textChannel;
  }

  async function sendFallback(
    player: string,
    message: string,
  ): Promise<void> {
    try {
      const channel = await getTextChannel(options.config.CHAT_CHANNEL_ID);
      if (!channel) {
        return;
      }
      await channel.send({
        content: `**${escapeDiscordMarkdown(player)}**: ${message}`.slice(
          0,
          DISCORD_MESSAGE_LIMIT,
        ),
        allowedMentions: { parse: [] },
      });
    } catch (error) {
      log.error({ err: error }, 'failed to send Minecraft chat fallback');
    }
  }

  async function sendChatMessage(
    player: string,
    message: string,
  ): Promise<void> {
    try {
      const webhook = await options.webhook.get();
      await webhook.send({
        content: message.slice(0, DISCORD_MESSAGE_LIMIT),
        username: player,
        avatarURL: buildAvatarUrl(
          options.config.AVATAR_URL_TEMPLATE,
          player,
        ),
        allowedMentions: { parse: [] },
      });
    } catch (error) {
      log.warn(
        { err: error },
        'Minecraft webhook delivery failed, using plain message fallback',
      );
      // The webhook may have been deleted; re-resolve it on the next message.
      options.webhook.invalidate();
      await sendFallback(player, message);
    }
  }

  async function sendConsoleLine(body: string): Promise<void> {
    const channelId = options.config.CONSOLE_CHANNEL_ID;
    if (!channelId) {
      return;
    }
    const channel = await getTextChannel(channelId);
    if (!channel) {
      return;
    }
    await channel.send({
      content: toCodeBlock(body, CONSOLE_MAX_LENGTH),
      allowedMentions: { parse: [] },
    });
  }

  async function sendEvent(event: ServerEvent): Promise<void> {
    const channelId = options.config.FEED_CHANNEL_ID;
    if (!channelId) {
      return;
    }
    const channel = await getTextChannel(channelId);
    if (!channel) {
      return;
    }
    await channel.send({
      embeds: [buildEventEmbed(event)],
      allowedMentions: { parse: [] },
    });
  }

  async function handleDiscordMessage(message: Message): Promise<void> {
    try {
      if (message.author.bot || message.system) {
        return;
      }
      if (!message.inGuild()) {
        return;
      }
      if (message.channelId !== options.config.CHAT_CHANNEL_ID) {
        return;
      }

      const attachmentCount = message.attachments.size;
      if (message.content.trim() === '' && attachmentCount === 0) {
        return;
      }

      if (!options.state.isOnline()) {
        const now = Date.now();
        if (now - lastOfflineNotice >= OFFLINE_NOTICE_COOLDOWN_MS) {
          lastOfflineNotice = now;
          await message.reply({
            content: OFFLINE_NOTICE,
            allowedMentions: { parse: [] },
          });
        }
        return;
      }

      const text = formatForMinecraft(message.content, attachmentCount);
      if (text === '') {
        return;
      }

      const command = buildTellrawCommand(
        options.config.MC_PREFIX,
        message.author.username,
        text,
      );
      const queued = options.queue.enqueue(async () => {
        await options.rest.executeCommand(command);
      });
      if (!queued) {
        log.warn(
          'Discord -> Minecraft queue is full, dropping message',
        );
        return;
      }

      // Remember only lines this bridge actually sent, so the echoed console
      // line can be suppressed without filtering legitimate player messages.
      dedupe.record(`${message.author.username}:${text}`);
    } catch (error) {
      log.error(
        { err: error },
        'failed to relay Discord message to Minecraft',
      );
    }
  }

  async function handleConsoleLine(line: string): Promise<void> {
    try {
      const parsed = parseConsoleLine(line);
      if (!parsed) {
        // Unstructured lines (e.g. bare `ERROR ...`) are not classified by the
        // parser but may still be worth relaying to the console channel.
        if (
          options.config.CONSOLE_RELAY &&
          options.config.CONSOLE_CHANNEL_ID &&
          shouldRelayConsoleLine(line)
        ) {
          await sendConsoleLine(line.trim());
        }
        return;
      }

      if (parsed.type === 'chat') {
        // Suppress only lines the bridge itself just sent to Minecraft.
        if (dedupe.has(`${parsed.player}:${parsed.message}`)) {
          return;
        }
        await sendChatMessage(parsed.player, parsed.message);
        return;
      }

      if (parsed.type === 'other') {
        if (!options.config.CONSOLE_RELAY || !options.config.CONSOLE_CHANNEL_ID) {
          return;
        }
        if (!shouldRelayConsoleLine(parsed.body)) {
          return;
        }
        await sendConsoleLine(parsed.body);
        return;
      }

      if (!options.config.EVENT_FEED || !options.config.FEED_CHANNEL_ID) {
        return;
      }
      const event = toServerEvent(parsed);
      if (event) {
        await sendEvent(event);
      }
    } catch (error) {
      log.error(
        { err: error },
        'failed to relay Minecraft console line',
      );
    }
  }

  return { handleDiscordMessage, handleConsoleLine };
}
