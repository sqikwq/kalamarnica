import {
  ActivityType,
  Events,
  type Client,
} from 'discord.js';

import { RateLimitedQueue } from './bridge/queue';
import { ConfigError, loadConfig, type AppConfig } from './config';
import { createAuditLogger } from './discord/audit';
import { createChatBridge } from './discord/chatBridge';
import { createDiscordClient } from './discord/client';
import { registerCommands } from './discord/commands';
import { Cooldown, type CommandContext } from './discord/commands/types';
import { registerInteractions } from './discord/interactions';
import { MinecraftWebhook } from './discord/webhook';
import { ExarotonRest } from './exaroton/rest';
import { ExarotonSocket } from './exaroton/ws';
import { createHealthServer } from './health';
import { createLogger } from './logger';
import { ServerState } from './state';
import type { ServerInfo, ServerSnapshot } from './types';

const PRESENCE_INTERVAL_MS = 60_000;
const HEALTHCHECKS_INTERVAL_MS = 60_000;
const START_COOLDOWN_MS = 60_000;

/** Loads `.env` from the cwd when present; existing env vars win. */
function loadDotEnv(): void {
  try {
    process.loadEnvFile();
  } catch {
    // No .env file (or unsupported runtime); rely on the environment.
  }
}

/** Loads config, exiting with a readable message on validation errors. */
function loadConfigOrExit(): AppConfig {
  try {
    return loadConfig();
  } catch (error) {
    if (error instanceof ConfigError) {
      console.error('Błąd konfiguracji:');
      for (const issue of error.issues) {
        console.error(`  - ${issue}`);
      }
      process.exit(1);
    }
    throw error;
  }
}

/** Text shown in the bot presence, derived from the current snapshot. */
function presenceText(snapshot: Readonly<ServerSnapshot>): string {
  const info = snapshot.info;
  if (!info || info.status === 0) {
    return '⚫ Offline';
  }
  if (info.status === 1) {
    return `🟢 ${info.players.count}/${info.players.max} online`;
  }
  if (info.status === 7) {
    return '🔴 Crash';
  }
  return '🟠 Startuje';
}

function updatePresence(client: Client, state: ServerState): void {
  const user = client.user;
  if (!user) {
    return;
  }
  try {
    user.setPresence({
      activities: [
        { name: presenceText(state.get()), type: ActivityType.Watching },
      ],
      status: 'online',
    });
  } catch {
    // Presence is cosmetic; ignore transient gateway errors.
  }
}

async function main(): Promise<void> {
  loadDotEnv();
  const config = loadConfigOrExit();
  const log = createLogger(config.LOG_LEVEL);

  process.on('unhandledRejection', (reason) => {
    log.error({ err: reason }, 'unhandled promise rejection');
  });
  process.on('uncaughtException', (error) => {
    log.error({ err: error }, 'uncaught exception');
    // The supervisor (docker/systemd) restarts the process; continuing after
    // an uncaught exception risks running in an inconsistent state.
    process.exit(1);
  });

  const state = new ServerState();
  const rest = new ExarotonRest(
    config.EXAROTON_TOKEN,
    config.EXAROTON_SERVER_ID,
  );
  const queue = new RateLimitedQueue({
    maxPerSecond: 5,
    maxSize: config.MAX_QUEUE_SIZE,
    logger: log,
  });

  // Prime the snapshot before the websocket starts emitting updates.
  try {
    state.updateInfo(await rest.getServer());
  } catch (error) {
    log.warn({ err: error }, 'failed to fetch initial server state');
  }

  const ws = new ExarotonSocket({
    token: config.EXAROTON_TOKEN,
    serverId: config.EXAROTON_SERVER_ID,
    logger: log,
  });

  ws.on('status', (info: ServerInfo) => state.updateInfo(info));
  ws.on('tick', (tick: { averageTickTime: number }) =>
    state.updateTick(tick),
  );
  ws.on('stats', (stats: { memory: { percent: number; usage: number } }) =>
    state.updateStats(stats),
  );
  ws.on('state', ({ connected }: { connected: boolean }) =>
    state.setWsConnected(connected),
  );
  ws.on('error', (error: Error) =>
    log.warn({ err: error }, 'exaroton websocket error'),
  );

  const client = createDiscordClient();
  const webhook = new MinecraftWebhook(client, config.CHAT_CHANNEL_ID, log);
  const bridge = createChatBridge({
    client,
    config,
    rest,
    queue,
    state,
    webhook,
    logger: log,
  });
  ws.on('console', (line: string) => {
    void bridge.handleConsoleLine(line);
  });
  ws.start();

  const audit = createAuditLogger({
    client,
    channelId: config.AUDIT_CHANNEL_ID,
    logger: log,
  });
  const ctx: CommandContext = {
    config,
    rest,
    queue,
    state,
    logger: log,
    audit,
    client,
    startCooldown: new Cooldown(START_COOLDOWN_MS),
  };

  client.on(Events.MessageCreate, (message) => {
    void bridge.handleDiscordMessage(message);
  });
  registerInteractions(client, ctx);

  const health = createHealthServer({
    port: config.HEALTH_PORT,
    host: '0.0.0.0',
    state,
  });
  try {
    const address = await health.start();
    log.info({ port: address.port }, 'health server listening');
  } catch (error) {
    log.error({ err: error }, 'failed to start health server');
  }

  try {
    await client.login(config.DISCORD_TOKEN);
  } catch (error) {
    log.error({ err: error }, 'failed to log in to Discord');
    ws.stop();
    await health.close().catch(() => undefined);
    process.exit(1);
  }

  log.info({ user: client.user?.tag }, 'Discord client ready');

  try {
    await registerCommands(client, config.DISCORD_GUILD_ID, log);
  } catch (error) {
    log.error({ err: error }, 'failed to register slash commands');
  }

  updatePresence(client, state);
  const presenceTimer = setInterval(
    () => updatePresence(client, state),
    PRESENCE_INTERVAL_MS,
  );

  let healthchecksTimer: NodeJS.Timeout | undefined;
  const healthchecksUrl = config.HEALTHCHECKS_URL;
  if (healthchecksUrl) {
    const ping = () => {
      void fetch(healthchecksUrl, {
        signal: AbortSignal.timeout(10_000),
      }).catch((error) => {
        log.debug({ err: error }, 'healthchecks ping failed');
      });
    };
    ping();
    healthchecksTimer = setInterval(ping, HEALTHCHECKS_INTERVAL_MS);
  }

  let shuttingDown = false;
  const shutdown = async (signal: string): Promise<void> => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    log.info({ signal }, 'shutting down');

    clearInterval(presenceTimer);
    if (healthchecksTimer) {
      clearInterval(healthchecksTimer);
    }

    ws.stop();
    let healthTimer: NodeJS.Timeout | undefined;
    await Promise.race([
      health
        .close()
        .catch((error) =>
          log.warn({ err: error }, 'failed to close health server'),
        ),
      new Promise<void>((resolve) => {
        healthTimer = setTimeout(() => {
          log.warn('health server close timed out, continuing shutdown');
          resolve();
        }, 5_000);
        healthTimer.unref?.();
      }),
    ]);
    if (healthTimer) {
      clearTimeout(healthTimer);
    }
    client.destroy();
    process.exit(0);
  };

  process.on('SIGTERM', () => {
    void shutdown('SIGTERM');
  });
  process.on('SIGINT', () => {
    void shutdown('SIGINT');
  });
}

void main().catch((error) => {
  // The logger may not exist yet if startup failed early.
  console.error('Fatal startup error:', error);
  process.exit(1);
});
