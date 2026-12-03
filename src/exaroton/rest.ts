import { logger } from '../logger';
import type { ServerInfo } from '../types';

const DEFAULT_BASE_URL = 'https://api.exaroton.com/v1';
const DEFAULT_TIMEOUT_MS = 10_000;
const DEFAULT_RETRY_DELAYS_MS = [500, 1500];
const DEFAULT_MAX_RATE_LIMIT_RETRIES = 2;
const MAX_RETRY_AFTER_MS = 10_000;

type HttpMethod = 'GET' | 'POST' | 'PUT' | 'DELETE';

interface Envelope<T> {
  success: boolean;
  error?: string | null;
  data?: T;
}

/** Options accepted by {@link ExarotonRest}. */
export interface ExarotonRestOptions {
  baseUrl?: string;
  timeoutMs?: number;
  /** Injectable fetch implementation (defaults to the global fetch). */
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  retryDelaysMs?: number[];
  maxRateLimitRetries?: number;
}

/** Raised when the exaroton API returns an error envelope or HTTP error. */
export class ExarotonApiError extends Error {
  public readonly statusCode?: number;
  public readonly apiError?: string | null;

  constructor(message: string, statusCode?: number, apiError?: string | null) {
    super(message);
    this.name = 'ExarotonApiError';
    this.statusCode = statusCode;
    this.apiError = apiError;
  }
}

/** Raised when a network failure survives all retries. */
export class ExarotonNetworkError extends Error {
  public readonly cause?: unknown;

  constructor(message: string, cause?: unknown) {
    super(message);
    this.name = 'ExarotonNetworkError';
    this.cause = cause;
  }
}

/** Parse a `Retry-After` header (seconds or HTTP date) into milliseconds. */
function parseRetryAfter(value: string | null): number {
  if (!value) {
    return 1000;
  }
  const seconds = Number(value);
  if (Number.isFinite(seconds)) {
    return Math.max(0, Math.min(seconds * 1000, MAX_RETRY_AFTER_MS));
  }
  const date = Date.parse(value);
  if (Number.isFinite(date)) {
    return Math.max(0, Math.min(date - Date.now(), MAX_RETRY_AFTER_MS));
  }
  return 1000;
}

/** Thin, typed client for the exaroton REST API. */
export class ExarotonRest {
  private readonly token: string;
  private readonly serverId: string;
  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly retryDelaysMs: number[];
  private readonly maxRateLimitRetries: number;

  constructor(
    token: string,
    serverId: string,
    fetchImplOrOptions: typeof fetch | ExarotonRestOptions = {},
  ) {
    const isFetch = typeof fetchImplOrOptions === 'function';
    const options: ExarotonRestOptions = isFetch
      ? { fetchImpl: fetchImplOrOptions as typeof fetch }
      : fetchImplOrOptions;

    if (!token) {
      throw new Error('ExarotonRest: token is required');
    }
    if (!serverId) {
      throw new Error('ExarotonRest: serverId is required');
    }

    this.token = token;
    this.serverId = serverId;
    this.baseUrl = (options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, '');
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch;
    this.sleep =
      options.sleep ??
      ((ms) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
    this.retryDelaysMs = options.retryDelaysMs ?? DEFAULT_RETRY_DELAYS_MS;
    this.maxRateLimitRetries =
      options.maxRateLimitRetries ?? DEFAULT_MAX_RATE_LIMIT_RETRIES;
  }

  private serverPath(suffix = ''): string {
    return `/servers/${encodeURIComponent(this.serverId)}/${suffix}`;
  }

  /**
   * Performs a request and unwraps the `{ success, error, data }` envelope.
   * Retries network errors and 5xx responses; honours `Retry-After` on 429.
   */
  private async request<T>(
    method: HttpMethod,
    path: string,
    body?: unknown,
  ): Promise<T> {
    const url = `${this.baseUrl}${path}`;
    let currentMethod: HttpMethod = method;
    let retries = 0;
    let rateLimitRetries = 0;

    for (;;) {
      let response: Response;
      try {
        response = await this.fetchImpl(url, {
          method: currentMethod,
          headers: this.headers(body !== undefined),
          body: body !== undefined ? JSON.stringify(body) : undefined,
          signal: AbortSignal.timeout(this.timeoutMs),
        });
      } catch (error) {
        if (retries < this.retryDelaysMs.length) {
          const delay = this.retryDelaysMs[retries] ?? 1500;
          retries += 1;
          logger.debug({ path, retries, delay }, 'exaroton request failed, retrying');
          await this.sleep(delay);
          continue;
        }
        const reason = error instanceof Error ? error.message : String(error);
        throw new ExarotonNetworkError(
          `Request to ${path} failed after ${retries + 1} attempts: ${reason}`,
          error,
        );
      }

      if (response.status === 429) {
        if (rateLimitRetries >= this.maxRateLimitRetries) {
          throw new ExarotonApiError(
            'exaroton API rate limit exceeded',
            429,
            'rate_limited',
          );
        }
        const waitMs = parseRetryAfter(response.headers.get('retry-after'));
        rateLimitRetries += 1;
        logger.warn({ path, waitMs, attempt: rateLimitRetries }, 'exaroton rate limited, waiting');
        await this.sleep(waitMs);
        continue;
      }

      // Some deployments expose start/stop/restart as POST only.
      if (response.status === 405 && currentMethod === 'GET') {
        logger.debug({ path }, 'exaroton GET returned 405, retrying as POST');
        currentMethod = 'POST';
        continue;
      }

      if (response.status >= 500 && retries < this.retryDelaysMs.length) {
        const delay = this.retryDelaysMs[retries] ?? 1500;
        retries += 1;
        logger.debug({ path, status: response.status, retries, delay }, 'exaroton 5xx, retrying');
        await this.sleep(delay);
        continue;
      }

      const raw = await response.text();
      let envelope: Envelope<T> | undefined;
      if (raw.trim() !== '') {
        try {
          envelope = JSON.parse(raw) as Envelope<T>;
        } catch {
          throw new ExarotonApiError(
            `Invalid JSON from ${path} (HTTP ${response.status})`,
            response.status,
          );
        }
      }

      if (!response.ok) {
        const message =
          envelope?.error ?? response.statusText ?? 'unknown error';
        throw new ExarotonApiError(
          `exaroton request to ${path} failed (HTTP ${response.status}): ${message}`,
          response.status,
          envelope?.error ?? null,
        );
      }

      if (!envelope || envelope.success !== true) {
        const message = envelope?.error ?? 'unknown error';
        throw new ExarotonApiError(
          `exaroton API error: ${message}`,
          response.status,
          envelope?.error ?? null,
        );
      }

      return envelope.data as T;
    }
  }

  private headers(hasBody: boolean): Record<string, string> {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${this.token}`,
      Accept: 'application/json',
    };
    if (hasBody) {
      headers['Content-Type'] = 'application/json';
    }
    return headers;
  }

  /** Fetches the server object, including status and players. */
  getServer(): Promise<ServerInfo> {
    return this.request<ServerInfo>('GET', this.serverPath());
  }

  /** Starts the server. */
  async startServer(): Promise<void> {
    await this.request<unknown>('GET', this.serverPath('start/'));
  }

  /** Stops the server. */
  async stopServer(): Promise<void> {
    await this.request<unknown>('GET', this.serverPath('stop/'));
  }

  /** Restarts the server. */
  async restartServer(): Promise<void> {
    await this.request<unknown>('GET', this.serverPath('restart/'));
  }

  /** Executes a command on the server console. */
  async executeCommand(command: string): Promise<void> {
    await this.request<unknown>('POST', this.serverPath('command/'), {
      command,
    });
  }

  /** Reads a named player list. */
  getPlayerList(list: string): Promise<string[]> {
    return this.request<string[]>(
      'GET',
      this.serverPath(`playerlists/${encodeURIComponent(list)}/`),
    );
  }

  /** Adds entries to a player list and returns the updated list. */
  addPlayers(list: string, entries: string[]): Promise<string[]> {
    return this.request<string[]>(
      'PUT',
      this.serverPath(`playerlists/${encodeURIComponent(list)}/`),
      { entries },
    );
  }

  /** Removes entries from a player list and returns the updated list. */
  removePlayers(list: string, entries: string[]): Promise<string[]> {
    return this.request<string[]>(
      'DELETE',
      this.serverPath(`playerlists/${encodeURIComponent(list)}/`),
      { entries },
    );
  }

  /** Returns the latest log content as a string. */
  async getLog(): Promise<string> {
    const data = await this.request<{ content?: string }>(
      'GET',
      this.serverPath('logs/'),
    );
    return data?.content ?? '';
  }

  /** Shares the current log and returns its public link. */
  shareLog(): Promise<{ id: string; url: string; raw?: string }> {
    return this.request<{ id: string; url: string; raw?: string }>(
      'GET',
      this.serverPath('logs/share/'),
    );
  }

  /** Returns account information, including remaining credits. */
  getAccount(): Promise<{ id: string; name: string; credits: number; email?: string }> {
    return this.request<{ id: string; name: string; credits: number; email?: string }>(
      'GET',
      '/account/',
    );
  }

  /** Extends the server time by the configured amount. */
  async extendTime(): Promise<void> {
    await this.request<unknown>('POST', this.serverPath('extend-time/'));
  }

  /** Returns the configured RAM amount in MB. */
  async getRam(): Promise<number> {
    const data = await this.request<{ ram?: number }>(
      'GET',
      this.serverPath('options/ram/'),
    );
    return Number(data?.ram ?? 0);
  }
}
