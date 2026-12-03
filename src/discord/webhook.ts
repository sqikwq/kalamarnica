import type { Collection, Client, Webhook } from 'discord.js';
import type { Logger } from 'pino';

/** Name used for the chat bridge webhook; also used to find it again. */
export const MINECRAFT_WEBHOOK_NAME = 'Minecraft';

/** Structural view of a channel that can own webhooks. */
interface WebhookChannel {
  fetchWebhooks(): Promise<Collection<string, Webhook>>;
  createWebhook(options: {
    name: string;
    reason?: string;
  }): Promise<Webhook>;
}

function isWebhookChannel(channel: unknown): channel is WebhookChannel {
  if (typeof channel !== 'object' || channel === null) {
    return false;
  }
  const candidate = channel as {
    fetchWebhooks?: unknown;
    createWebhook?: unknown;
  };
  return (
    typeof candidate.fetchWebhooks === 'function' &&
    typeof candidate.createWebhook === 'function'
  );
}

/**
 * Lazily resolves (and caches in memory) the `Minecraft` webhook on the chat
 * channel. Creating a webhook requires the bot to have the `Manage Webhooks`
 * permission on that channel.
 */
export class MinecraftWebhook {
  private cached: Webhook | null = null;
  private pending: Promise<Webhook> | null = null;

  constructor(
    private readonly client: Client,
    private readonly channelId: string,
    private readonly logger: Pick<Logger, 'debug' | 'warn' | 'error'>,
  ) {}

  /** Returns the cached webhook, creating it on first use. */
  get(): Promise<Webhook> {
    if (this.cached) {
      return Promise.resolve(this.cached);
    }
    if (!this.pending) {
      this.pending = this.resolve().finally(() => {
        this.pending = null;
      });
    }
    return this.pending;
  }

  private async resolve(): Promise<Webhook> {
    const channel = await this.client.channels.fetch(this.channelId);
    if (!isWebhookChannel(channel)) {
      throw new Error(
        `Channel ${this.channelId} does not support webhooks`,
      );
    }

    const webhooks = await channel.fetchWebhooks();
    let webhook =
      webhooks.find((candidate) => candidate.name === MINECRAFT_WEBHOOK_NAME) ??
      null;

    if (!webhook) {
      this.logger.debug(
        { channelId: this.channelId },
        'creating Minecraft webhook',
      );
      webhook = await channel.createWebhook({
        name: MINECRAFT_WEBHOOK_NAME,
        reason: 'Kalamarnica chat bridge',
      });
    }

    this.cached = webhook;
    return webhook;
  }

  /** Drops the cached reference so the next call re-resolves it. */
  invalidate(): void {
    this.cached = null;
  }
}
