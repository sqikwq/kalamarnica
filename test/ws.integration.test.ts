import type { AddressInfo } from 'node:net';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebSocketServer, type WebSocket } from 'ws';

import { ExarotonSocket } from '../src/exaroton/ws';

interface WireMessage {
  stream?: string;
  type?: string;
  data?: unknown;
}

const logger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
};

let wss: WebSocketServer;
let socket: ExarotonSocket | undefined;
let serverSocket: WebSocket | undefined;
let connectionPromise: Promise<WebSocket>;
let url: string;
let received: WireMessage[];
let connectionCount: number;

beforeEach(async () => {
  received = [];
  serverSocket = undefined;
  connectionCount = 0;

  wss = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  connectionPromise = new Promise<WebSocket>((resolve) => {
    wss.on('connection', (ws) => {
      connectionCount += 1;
      serverSocket = ws;
      ws.on('message', (data) => {
        received.push(JSON.parse(data.toString()) as WireMessage);
      });
      resolve(ws);
    });
  });

  await new Promise<void>((resolve, reject) => {
    wss.once('listening', () => resolve());
    wss.once('error', reject);
  });

  const address = wss.address() as AddressInfo;
  url = `ws://127.0.0.1:${address.port}/`;
});

afterEach(async () => {
  socket?.stop();
  socket = undefined;

  serverSocket?.terminate();
  for (const client of wss.clients) {
    client.terminate();
  }

  await new Promise<void>((resolve) => {
    wss.close(() => resolve());
  });
});

function createSocket(now?: () => number): ExarotonSocket {
  const instance = new ExarotonSocket({
    token: 'test-token',
    serverId: 'test-server',
    url,
    reconnectBaseMs: 10,
    reconnectMaxMs: 20,
    heartbeatIntervalMs: 60_000,
    idlePingMs: 60_000,
    deadAfterMs: 120_000,
    now,
    logger,
  });
  socket = instance;
  instance.start();
  return instance;
}

async function flush(ms = 25): Promise<void> {
  await new Promise<void>((resolve) => setTimeout(resolve, ms));
}

function send(message: WireMessage): void {
  serverSocket?.send(JSON.stringify(message));
}

function sendStatus(status: number): void {
  send({ stream: 'status', type: 'status', data: { status } });
}

function starts(): WireMessage[] {
  return received.filter((message) => message.type === 'start');
}

describe('ExarotonSocket subscription state machine', () => {
  it('(a) does not subscribe on ready while the server is offline', async () => {
    createSocket();
    await connectionPromise;

    sendStatus(0);
    await flush();
    send({ type: 'ready' });
    await flush();

    expect(starts()).toHaveLength(0);
  });

  it('(b) subscribes to console/tick/stats when the status becomes online', async () => {
    createSocket();
    await connectionPromise;

    sendStatus(0);
    await flush();
    send({ type: 'ready' });
    await flush();
    sendStatus(1);
    await flush();

    expect(starts()).toEqual([
      { stream: 'console', type: 'start', data: { tail: 0 } },
      { stream: 'tick', type: 'start' },
      { stream: 'stats', type: 'start' },
    ]);
  });

  it('(c) does not duplicate starts on later online status updates', async () => {
    createSocket();
    await connectionPromise;

    send({ type: 'ready' });
    await flush();
    sendStatus(1);
    await flush();

    expect(starts()).toHaveLength(3);

    send({ stream: 'console', type: 'started' });
    send({ stream: 'tick', type: 'started' });
    send({ stream: 'stats', type: 'started' });
    sendStatus(1);
    await flush();

    expect(starts()).toHaveLength(3);
  });

  it('(d) resubscribes after a connected event even when confirmed', async () => {
    createSocket();
    await connectionPromise;

    send({ type: 'ready' });
    await flush();
    sendStatus(1);
    await flush();

    send({ stream: 'console', type: 'started' });
    send({ stream: 'tick', type: 'started' });
    send({ stream: 'stats', type: 'started' });
    await flush();

    send({ type: 'connected' });
    await flush();

    const messages = starts();
    expect(messages).toHaveLength(6);
    expect(messages.slice(3).map((message) => message.stream)).toEqual([
      'console',
      'tick',
      'stats',
    ]);
  });

  it('(e) retries unconfirmed streams after the interval and stops once confirmed', async () => {
    let now = 0;
    const instance = createSocket(() => now);
    await connectionPromise;

    send({ type: 'ready' });
    await flush();
    sendStatus(1);
    await flush();
    expect(starts()).toHaveLength(3);

    now = 5_000;
    instance.retrySubscriptions();
    await flush();
    expect(starts()).toHaveLength(3);

    now = 15_000;
    instance.retrySubscriptions();
    await flush();
    expect(starts()).toHaveLength(6);

    send({ stream: 'console', type: 'started' });
    send({ stream: 'tick', type: 'started' });
    send({ stream: 'stats', type: 'started' });
    await flush();

    now = 30_000;
    instance.retrySubscriptions();
    await flush();
    expect(starts()).toHaveLength(6);
  });

  it('(f) stop closes the socket, clears state and never reconnects', async () => {
    const instance = createSocket();
    await connectionPromise;

    send({ type: 'ready' });
    await flush();
    sendStatus(1);
    await flush();

    let closed = false;
    serverSocket?.once('close', () => {
      closed = true;
    });

    instance.stop();
    await flush(100);

    expect(closed).toBe(true);
    expect(instance.isConnected()).toBe(false);
    expect(connectionCount).toBe(1);

    const before = starts().length;
    instance.retrySubscriptions();
    await flush();
    expect(starts()).toHaveLength(before);
  });
});
