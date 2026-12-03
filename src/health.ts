import { createServer, type Server } from 'node:http';

import type { ServerSnapshot } from './types';

/** Minimal state surface required by the health endpoints. */
export interface HealthState {
  get(): Readonly<ServerSnapshot>;
}

/** Options accepted by {@link createHealthServer}. */
export interface HealthServerOptions {
  port: number;
  /** Bind address; defaults to `0.0.0.0` (docker friendly). */
  host?: string;
  state: HealthState;
  /** Injectable start time, used to compute `uptime` in seconds. */
  startedAt?: number;
}

/** Handle returned by {@link createHealthServer}. */
export interface HealthServer {
  readonly server: Server;
  start(): Promise<{ host: string; port: number }>;
  close(): Promise<void>;
}

/**
 * Creates a tiny HTTP server exposing:
 * - `GET /health`  -> JSON snapshot (`200` while the process is alive)
 * - `GET /healthz` -> plain `ok` for container probes
 *
 * A stopped Minecraft server is a normal state, so the endpoints always
 * answer `200` as long as the bot process itself is healthy.
 */
export function createHealthServer(options: HealthServerOptions): HealthServer {
  const host = options.host ?? '0.0.0.0';
  const startedAt = options.startedAt ?? Date.now();

  const server = createServer((request, response) => {
    try {
      const path = (request.url ?? '/').split('?')[0];

      if (request.method !== 'GET') {
        response.writeHead(405, { 'content-type': 'text/plain; charset=utf-8' });
        response.end('method not allowed');
        return;
      }

      if (path === '/healthz') {
        response.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });
        response.end('ok');
        return;
      }

      if (path === '/health') {
        const snapshot = options.state.get();
        const body = {
          ok: true,
          uptime: Math.floor((Date.now() - startedAt) / 1000),
          ws: snapshot.wsConnected,
          mc: {
            status: snapshot.info?.status ?? 0,
            players: snapshot.info?.players.count ?? 0,
          },
        };
        response.writeHead(200, {
          'content-type': 'application/json; charset=utf-8',
        });
        response.end(JSON.stringify(body));
        return;
      }

      response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
      response.end('not found');
    } catch {
      // Never let a health probe crash the process.
      response.writeHead(200, {
        'content-type': 'application/json; charset=utf-8',
      });
      response.end(JSON.stringify({ ok: false }));
    }
  });

  return {
    server,
    start() {
      return new Promise((resolve, reject) => {
        const onError = (error: Error) => {
          server.off('error', onError);
          reject(error);
        };
        server.once('error', onError);
        server.listen(options.port, host, () => {
          server.off('error', onError);
          const address = server.address();
          const port =
            address !== null && typeof address === 'object'
              ? address.port
              : options.port;
          resolve({ host, port });
        });
      });
    },
    close() {
      return new Promise((resolve, reject) => {
        if (!server.listening) {
          server.closeAllConnections?.();
          resolve();
          return;
        }
        server.close((error) => (error ? reject(error) : resolve()));
        // Keep-alive connections would otherwise delay the close callback.
        server.closeAllConnections?.();
      });
    },
  };
}
