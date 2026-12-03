import type { Client, Message } from 'discord.js';
import { describe, expect, it, vi } from 'vitest';

import type { RateLimitedQueue } from '../src/bridge/queue';
import type { AppConfig } from '../src/config';
import { createChatBridge } from '../src/discord/chatBridge';
import type { MinecraftWebhook } from '../src/discord/webhook';
import type { ExarotonRest } from '../src/exaroton/rest';
import { ServerState } from '../src/state';
import type { ServerInfo } from '../src/types';

const INFO: ServerInfo = {
  id: 'server-id',
  name: 'Test Server',
  address: 'test.exaroton.me',
  motd: 'A Minecraft Server',
  status: 1,
  players: { max: 20, count: 0, list: [] },
};

const BASE_CONFIG = {
  CHAT_CHANNEL_ID: 'chat-channel',
  CONSOLE_CHANNEL_ID: 'console-channel',
  FEED_CHANNEL_ID: 'feed-channel',
  CONSOLE_RELAY: true,
  EVENT_FEED: false,
  MC_PREFIX: '[Discord]',
  AVATAR_URL_TEMPLATE: 'https://mc-heads.net/avatar/{player}/64',
} as unknown as AppConfig;

type SendMock = ReturnType<typeof vi.fn>;

interface Harness {
  bridge: ReturnType<typeof createChatBridge>;
  state: ServerState;
  executeCommand: ReturnType<typeof vi.fn>;
  webhookSend: SendMock;
  channelSends: Map<string, SendMock>;
}

function createHarness(options: {
  online?: boolean;
  config?: Partial<AppConfig>;
} = {}): Harness {
  const state = new ServerState();
  if (options.online !== false) {
    state.updateInfo(INFO);
  }

  const executeCommand = vi.fn(async () => undefined);
  const rest = { executeCommand } as unknown as ExarotonRest;

  const queue = {
    enqueue: (task: () => Promise<void>) => {
      void task();
      return true;
    },
    whenIdle: () => Promise.resolve(),
  } as unknown as RateLimitedQueue;

  const webhookSend = vi.fn(async () => undefined);
  const webhook = {
    get: async () => ({ send: webhookSend }),
    invalidate: vi.fn(),
  } as unknown as MinecraftWebhook;

  const channelSends = new Map<string, SendMock>();
  const client = {
    channels: {
      fetch: async (id: string) => {
        const send = vi.fn(async () => undefined);
        channelSends.set(id, send);
        return {
          id,
          isTextBased: () => true,
          isDMBased: () => false,
          send,
        };
      },
    },
  } as unknown as Client;

  const bridge = createChatBridge({
    client,
    config: { ...BASE_CONFIG, ...options.config } as AppConfig,
    rest,
    queue,
    state,
    webhook,
    logger: {
      debug: () => undefined,
      info: () => undefined,
      warn: () => undefined,
      error: () => undefined,
    },
  });

  return { bridge, state, executeCommand, webhookSend, channelSends };
}

function makeDiscordMessage(
  content: string,
  options: { username?: string } = {},
): { message: Message; reply: ReturnType<typeof vi.fn> } {
  const reply = vi.fn(async () => undefined);
  const message = {
    author: { bot: false, username: options.username ?? 'Admin' },
    system: false,
    inGuild: () => true,
    channelId: BASE_CONFIG.CHAT_CHANNEL_ID,
    content,
    attachments: { size: 0 },
    reply,
  } as unknown as Message;
  return { message, reply };
}

const PREFIX = '[14:20:56] [Server thread/INFO]: ';

describe('chat bridge', () => {
  it('relays a player message that starts with the configured prefix', async () => {
    const { bridge, webhookSend } = createHarness();

    await bridge.handleConsoleLine(`${PREFIX}<Steve> [Discord] hej`);

    expect(webhookSend).toHaveBeenCalledTimes(1);
    const payload = webhookSend.mock.calls[0][0] as {
      content: string;
      username: string;
    };
    expect(payload.username).toBe('Steve');
    expect(payload.content).toBe('[Discord] hej');
  });

  it('relays the same message twice within the TTL', async () => {
    const { bridge, webhookSend } = createHarness();

    await bridge.handleConsoleLine(`${PREFIX}<Steve> tak`);
    await bridge.handleConsoleLine(`${PREFIX}<Steve> tak`);

    expect(webhookSend).toHaveBeenCalledTimes(2);
  });

  it('drops the echoed line that the bridge itself just sent', async () => {
    const { bridge, webhookSend, executeCommand } = createHarness();
    const { message } = makeDiscordMessage('hello', { username: 'Steve' });

    await bridge.handleDiscordMessage(message);
    expect(executeCommand).toHaveBeenCalledTimes(1);

    await bridge.handleConsoleLine(`${PREFIX}<Steve> hello`);
    expect(webhookSend).not.toHaveBeenCalled();
  });

  it('replies to the first offline message only', async () => {
    const { bridge } = createHarness({ online: false });
    const first = makeDiscordMessage('hej');
    const second = makeDiscordMessage('hej');

    await bridge.handleDiscordMessage(first.message);
    await bridge.handleDiscordMessage(second.message);

    expect(first.reply).toHaveBeenCalledTimes(1);
    expect(second.reply).not.toHaveBeenCalled();
  });

  it('relays bare ERROR lines only when CONSOLE_RELAY is enabled', async () => {
    const enabled = createHarness();
    await enabled.bridge.handleConsoleLine('ERROR something broke');
    expect(enabled.channelSends.get('console-channel')).toHaveBeenCalledTimes(1);

    const disabled = createHarness({ config: { CONSOLE_RELAY: false } });
    await disabled.bridge.handleConsoleLine('ERROR something broke');
    expect(disabled.channelSends.get('console-channel')).toBeUndefined();
  });
});
