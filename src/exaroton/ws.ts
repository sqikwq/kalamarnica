import { EventEmitter } from 'node:events';

import WebSocket, { type RawData } from 'ws';

import type { Logger } from 'pino';

import { logger as defaultLogger } from '../logger';
import type { ServerInfo, ServerStatusCode } from '../types';

const DEFAULT_URL = 'wss://api.exaroton.com/v1/servers';
const RETRY_INTERVAL_MS = 15_000;

/** Statuses during which exaroton accepts stream subscriptions. */
const SUBSCRIBABLE_STATUSES: ReadonlySet<ServerStatusCode> = new Set([
  1, // ONLINE
  2, // STARTING
  3, // STOPPING
  4, // RESTARTING
]);

/** Substreams requested once the server is online. */
const SUBSTREAMS = ['console', 'tick', 'stats'] as const;
type SubStream = (typeof SUBSTREAMS)[number];

interface WireMessage {
  stream?: string;
  type?: string;
  data?: unknown;
}

/** Options accepted by {@link ExarotonSocket}. */
export interface ExarotonSocketOptions {
  token: string;
  serverId: string;
  /** Override the full websocket URL (useful for tests). */
  url?: string;
  reconnectBaseMs?: number;
  reconnectMaxMs?: number;
  heartbeatIntervalMs?: number;
  idlePingMs?: number;
  deadAfterMs?: number;
  /** How often unconfirmed subscriptions are retried (default 15 s). */
  retryIntervalMs?: number;
  /** Injectable clock (milliseconds); defaults to `Date.now`. */
  now?: () => number;
  logger?: Pick<Logger, 'debug' | 'info' | 'warn' | 'error'>;
}

/**
 * WebSocket client for the exaroton realtime API.
 *
 * Emits:
 * - `status`  (ServerInfo)
 * - `console` (string, raw line)
 * - `tick`    ({ averageTickTime: number })
 * - `stats`   ({ memory: { percent: number; usage: number } })
 * - `heap`    ({ usage: number })
 * - `state`   ({ connected: boolean; reason?: string })
 * - `error`   (Error)
 */
export class ExarotonSocket extends EventEmitter {
  private readonly token: string;
  private readonly serverId: string;
  private readonly url: string;
  private readonly reconnectBaseMs: number;
  private readonly reconnectMaxMs: number;
  private readonly heartbeatIntervalMs: number;
  private readonly idlePingMs: number;
  private readonly deadAfterMs: number;
  private readonly retryIntervalMs: number;
  private readonly now: () => number;
  private readonly log: Pick<Logger, 'debug' | 'info' | 'warn' | 'error'>;

  private socket: WebSocket | null = null;
  private stopped = true;
  private readyReceived = false;
  private gameConnected = false;
  private currentStatus: ServerStatusCode | undefined;
  private reconnectAttempt = 0;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private heartbeatTimer: NodeJS.Timeout | null = null;
  private retryTimer: NodeJS.Timeout | null = null;
  private lastInbound = 0;
  private lastPingSent = 0;
  /** Streams for which a `start` message has been sent. */
  private readonly requested = new Set<SubStream>();
  /** Streams for which the server confirmed a subscription (`started`). */
  private readonly confirmed = new Set<SubStream>();
  /** Last `start` timestamp per stream, used to avoid duplicate retries. */
  private readonly lastStartAt = new Map<SubStream, number>();

  constructor(options: ExarotonSocketOptions) {
    super();
    if (!options.token) {
      throw new Error('ExarotonSocket: token is required');
    }
    if (!options.serverId) {
      throw new Error('ExarotonSocket: serverId is required');
    }

    this.token = options.token;
    this.serverId = options.serverId;
    this.url =
      options.url ??
      `${DEFAULT_URL}/${encodeURIComponent(options.serverId)}/websocket`;
    this.reconnectBaseMs = options.reconnectBaseMs ?? 1000;
    this.reconnectMaxMs = options.reconnectMaxMs ?? 30_000;
    this.heartbeatIntervalMs = options.heartbeatIntervalMs ?? 10_000;
    this.idlePingMs = options.idlePingMs ?? 30_000;
    this.deadAfterMs = options.deadAfterMs ?? 60_000;
    this.retryIntervalMs = options.retryIntervalMs ?? RETRY_INTERVAL_MS;
    this.now = options.now ?? Date.now;
    this.log = options.logger ?? defaultLogger;
  }

  /** Starts the connection (and keeps it alive through reconnects). */
  start(): void {
    if (!this.stopped) {
      return;
    }
    this.stopped = false;
    this.startRetryTimer();
    this.connect();
  }

  /** Closes the connection cleanly and disables reconnecting. */
  stop(): void {
    this.stopped = true;
    this.clearReconnectTimer();
    this.stopHeartbeat();
    this.clearRetryTimer();

    const socket = this.socket;
    this.socket = null;
    this.readyReceived = false;
    this.gameConnected = false;
    this.clearSubscriptions();

    if (socket) {
      socket.removeAllListeners();
      try {
        if (
          socket.readyState === WebSocket.OPEN ||
          socket.readyState === WebSocket.CONNECTING
        ) {
          socket.close(1000, 'client shutdown');
        }
      } catch {
        // Ignore close errors during shutdown.
      }
    }

    this.emitState(false, 'stopped');
  }

  /** True when the transport is open and the stream is ready. */
  isConnected(): boolean {
    return (
      this.socket !== null &&
      this.socket.readyState === WebSocket.OPEN &&
      this.readyReceived
    );
  }

  private connect(): void {
    if (this.stopped) {
      return;
    }

    this.readyReceived = false;
    this.gameConnected = false;
    this.clearSubscriptions();
    this.lastInbound = Date.now();

    let socket: WebSocket;
    try {
      socket = new WebSocket(this.url, {
        headers: { Authorization: `Bearer ${this.token}` },
      });
    } catch (error) {
      this.log.error({ error }, 'Failed to create exaroton websocket');
      this.scheduleReconnect();
      return;
    }

    this.socket = socket;

    socket.on('open', () => {
      this.lastInbound = Date.now();
      this.log.debug({ url: this.url }, 'exaroton websocket open');
      this.startHeartbeat();
    });

    socket.on('message', (data: RawData) => {
      this.handleMessage(data);
    });

    socket.on('error', (error: Error) => {
      // The token is never logged; ws errors only expose the message.
      this.log.warn({ message: error.message }, 'exaroton websocket error');
      this.safeEmitError(error);
    });

    socket.on('close', (code: number, reason: Buffer) => {
      this.handleClose(socket, code, reason.toString());
    });
  }

  private handleClose(socket: WebSocket, code: number, reason: string): void {
    if (this.socket !== socket) {
      return;
    }
    this.socket = null;
    this.readyReceived = false;
    this.gameConnected = false;
    this.clearSubscriptions();
    this.stopHeartbeat();

    this.log.debug({ code, reason }, 'exaroton websocket closed');
    this.emitState(false, reason || `closed (${code})`);

    if (!this.stopped) {
      this.scheduleReconnect();
    }
  }

  private scheduleReconnect(): void {
    if (this.stopped) {
      return;
    }
    this.clearReconnectTimer();

    const base = Math.min(
      this.reconnectBaseMs * 2 ** this.reconnectAttempt,
      this.reconnectMaxMs,
    );
    // Add jitter of +/-20% to avoid synchronised reconnects.
    const jitter = base * (0.8 + Math.random() * 0.4);
    const delay = Math.round(jitter);
    this.reconnectAttempt += 1;

    this.log.info(
      { attempt: this.reconnectAttempt, delay },
      'scheduling exaroton websocket reconnect',
    );

    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, delay);

    // Do not keep the event loop alive just for a reconnect.
    this.reconnectTimer.unref?.();
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private startHeartbeat(): void {
    this.stopHeartbeat();
    this.heartbeatTimer = setInterval(
      () => this.heartbeat(),
      this.heartbeatIntervalMs,
    );
    this.heartbeatTimer.unref?.();
  }

  private stopHeartbeat(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  private startRetryTimer(): void {
    this.clearRetryTimer();
    this.retryTimer = setInterval(
      () => this.retrySubscriptions(),
      this.retryIntervalMs,
    );
    // Do not keep the event loop alive just for subscription retries.
    this.retryTimer.unref?.();
  }

  private clearRetryTimer(): void {
    if (this.retryTimer) {
      clearInterval(this.retryTimer);
      this.retryTimer = null;
    }
  }

  private heartbeat(): void {
    if (this.stopped) {
      return;
    }
    const idle = Date.now() - this.lastInbound;
    if (idle > this.deadAfterMs) {
      this.log.warn({ idle }, 'exaroton websocket looks dead, reconnecting');
      this.forceReconnect('heartbeat timeout');
      return;
    }
    if (idle > this.idlePingMs && Date.now() - this.lastPingSent > this.idlePingMs) {
      this.lastPingSent = Date.now();
      this.send({ type: 'ping' });
    }
  }

  /** Terminates the current socket; the close handler schedules a reconnect. */
  private forceReconnect(reason: string): void {
    const socket = this.socket;
    this.emitState(false, reason);
    if (!socket) {
      this.scheduleReconnect();
      return;
    }
    try {
      socket.terminate();
    } catch {
      this.scheduleReconnect();
    }
  }

  private handleMessage(data: RawData): void {
    this.lastInbound = Date.now();

    let message: WireMessage;
    try {
      message = JSON.parse(data.toString()) as WireMessage;
    } catch {
      this.log.debug('Ignoring non-JSON websocket message');
      return;
    }

    if (!message || typeof message !== 'object') {
      return;
    }

    // Subscription acknowledgements arrive as `{stream, type}`.
    if (message.stream !== undefined && this.isSubStream(message.stream)) {
      const stream = message.stream;
      if (message.type === 'started') {
        this.confirmed.add(stream);
        return;
      }
      if (message.type === 'stopped') {
        // The server ended the stream but we still want it: keep `requested`
        // so retrySubscriptions() can ask for it again after the interval.
        this.confirmed.delete(stream);
        return;
      }
    }

    if (message.stream === 'console' && message.type === 'line') {
      if (typeof message.data === 'string') {
        this.emit('console', message.data);
      }
      return;
    }

    if (message.stream === 'tick' && message.type === 'tick') {
      this.emit('tick', message.data);
      return;
    }

    if (message.stream === 'stats' && message.type === 'stats') {
      this.emit('stats', message.data);
      return;
    }

    if (message.stream === 'heap' && message.type === 'heap') {
      this.emit('heap', message.data);
      return;
    }

    if (message.stream === 'status' && message.type === 'status') {
      this.handleStatus(message.data as ServerInfo);
      return;
    }

    switch (message.type) {
      case 'ready':
        this.onReady();
        break;
      case 'connected':
        this.gameConnected = true;
        this.log.debug('Minecraft server connected');
        // A new game session invalidates every previous subscription.
        this.clearSubscriptions();
        this.subscribeAll();
        break;
      case 'disconnected':
        this.gameConnected = false;
        this.log.debug({ reason: message.data }, 'Minecraft server disconnected');
        this.unsubscribeAll();
        break;
      case 'keep-alive':
        // Heartbeat from the server; lastInbound was already refreshed.
        break;
      default:
        this.log.debug({ type: message.type }, 'Unhandled websocket message');
        break;
    }
  }

  private onReady(): void {
    this.reconnectAttempt = 0;
    this.readyReceived = true;
    this.log.info('exaroton websocket ready');
    this.emitState(true);
    // Do not subscribe here: wait for the first `status` message, which the
    // server sends by default. Subscribing while OFFLINE is ignored upstream
    // and would leave the console stream stuck for the whole session.
  }

  private handleStatus(info: ServerInfo): void {
    if (!info || typeof info !== 'object') {
      return;
    }
    const previousStatus = this.currentStatus;
    this.currentStatus = info.status;
    this.emit('status', info);

    if (this.isSubscribable(info.status)) {
      if (!this.isSubscribable(previousStatus)) {
        // Entering a runnable state starts a new game session, so any prior
        // subscription is stale and must be replaced.
        this.clearSubscriptions();
        this.subscribeAll();
      }
      return;
    }

    this.unsubscribeAll();
  }

  /** True for statuses in which exaroton accepts stream subscriptions. */
  private isSubscribable(status: ServerStatusCode | undefined): boolean {
    return status !== undefined && SUBSCRIBABLE_STATUSES.has(status);
  }

  /** Subscriptions require a ready socket and a runnable server status. */
  private canSubscribe(): boolean {
    if (!this.readyReceived || this.socket?.readyState !== WebSocket.OPEN) {
      return false;
    }
    return this.isSubscribable(this.currentStatus);
  }

  private subscribeAll(): void {
    if (!this.canSubscribe()) {
      return;
    }
    for (const stream of SUBSTREAMS) {
      this.subscribe(stream);
    }
  }

  private unsubscribeAll(): void {
    const active = new Set([...this.requested, ...this.confirmed]);
    for (const stream of SUBSTREAMS) {
      if (active.has(stream)) {
        this.send({ stream, type: 'stop' });
      }
    }
    this.clearSubscriptions();
  }

  private subscribe(stream: SubStream): void {
    if (!this.canSubscribe() || this.requested.has(stream)) {
      return;
    }
    if (this.send(this.startMessage(stream))) {
      this.requested.add(stream);
      this.lastStartAt.set(stream, this.now());
    }
  }

  /**
   * Re-sends `start` for streams that were requested but never confirmed.
   * A stream is only retried after {@link retryIntervalMs} elapsed, so the
   * periodic timer cannot flood the server with duplicates.
   */
  retrySubscriptions(): void {
    if (!this.canSubscribe()) {
      return;
    }
    const now = this.now();
    for (const stream of SUBSTREAMS) {
      if (!this.requested.has(stream) || this.confirmed.has(stream)) {
        continue;
      }
      const lastStart = this.lastStartAt.get(stream) ?? 0;
      if (now - lastStart < this.retryIntervalMs) {
        continue;
      }
      if (this.send(this.startMessage(stream))) {
        this.lastStartAt.set(stream, now);
      }
    }
  }

  private startMessage(stream: SubStream): Record<string, unknown> {
    return stream === 'console'
      ? { stream, type: 'start', data: { tail: 0 } }
      : { stream, type: 'start' };
  }

  private isSubStream(value: string): value is SubStream {
    return (SUBSTREAMS as readonly string[]).includes(value);
  }

  private clearSubscriptions(): void {
    this.requested.clear();
    this.confirmed.clear();
    this.lastStartAt.clear();
  }

  private send(message: Record<string, unknown>): boolean {
    const socket = this.socket;
    if (!socket || socket.readyState !== WebSocket.OPEN) {
      return false;
    }
    try {
      socket.send(JSON.stringify(message));
      return true;
    } catch (error) {
      this.log.debug({ error }, 'Failed to send websocket message');
      return false;
    }
  }

  private emitState(connected: boolean, reason?: string): void {
    this.emit('state', reason === undefined ? { connected } : { connected, reason });
  }

  private safeEmitError(error: Error): void {
    if (this.listenerCount('error') > 0) {
      this.emit('error', error);
    }
  }
}
