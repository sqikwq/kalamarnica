import { afterEach, describe, expect, it } from 'vitest';

import { createHealthServer, type HealthServer } from '../src/health';
import { ServerState } from '../src/state';
import type { ServerInfo } from '../src/types';

const INFO: ServerInfo = {
  id: 'server-id',
  name: 'Test Server',
  address: 'test.exaroton.me',
  motd: 'A Minecraft Server',
  status: 1,
  players: {
    max: 20,
    count: 3,
    list: ['Steve', 'Alex', 'Herobrine'],
  },
};

let server: HealthServer | undefined;

afterEach(async () => {
  if (server) {
    await server.close();
    server = undefined;
  }
});

describe('health server', () => {
  it('serves /health and /healthz on a random port', async () => {
    const state = new ServerState();
    state.updateInfo(INFO);

    server = createHealthServer({
      port: 0,
      host: '127.0.0.1',
      state,
    });
    const { port } = await server.start();

    const healthResponse = await fetch(
      `http://127.0.0.1:${port}/health`,
    );
    expect(healthResponse.status).toBe(200);

    const body = (await healthResponse.json()) as {
      ok: boolean;
      uptime: number;
      ws: boolean;
      mc: { status: number; players: number };
    };
    expect(body.ok).toBe(true);
    expect(body.ws).toBe(false);
    expect(body.mc.status).toBe(1);
    expect(body.mc.players).toBe(3);
    expect(body.uptime).toBeGreaterThanOrEqual(0);

    const healthzResponse = await fetch(
      `http://127.0.0.1:${port}/healthz`,
    );
    expect(healthzResponse.status).toBe(200);
    expect(await healthzResponse.text()).toBe('ok');
  });

  it('returns 200 even when the Minecraft server is offline', async () => {
    const state = new ServerState();
    server = createHealthServer({
      port: 0,
      host: '127.0.0.1',
      state,
    });
    const { port } = await server.start();

    const response = await fetch(`http://127.0.0.1:${port}/health`);
    expect(response.status).toBe(200);

    const body = (await response.json()) as {
      ok: boolean;
      mc: { status: number; players: number };
    };
    expect(body.ok).toBe(true);
    expect(body.mc.status).toBe(0);
    expect(body.mc.players).toBe(0);
  });

  it('closes the underlying server', async () => {
    const state = new ServerState();
    server = createHealthServer({
      port: 0,
      host: '127.0.0.1',
      state,
    });
    const { port } = await server.start();

    await server.close();
    server = undefined;

    await expect(
      fetch(`http://127.0.0.1:${port}/healthz`),
    ).rejects.toBeDefined();
  });
});
