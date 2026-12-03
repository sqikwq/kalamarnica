import type { Logger } from 'pino';

import { logger as defaultLogger } from '../logger';

/** Construction options for {@link RateLimitedQueue}. */
export interface RateLimitedQueueOptions {
  /** Maximum number of tasks started per second (token bucket refill rate). */
  maxPerSecond: number;
  /** Maximum number of tasks waiting in the queue before new ones are dropped. */
  maxSize: number;
  /** Injectable clock (milliseconds). Defaults to `Date.now`. */
  now?: () => number;
  /** Injectable sleep helper. Defaults to a real `setTimeout`. */
  sleep?: (ms: number) => Promise<void>;
  /** Injectable logger. Defaults to the shared application logger. */
  logger?: Pick<Logger, 'warn' | 'error'>;
}

/**
 * A FIFO queue that executes async tasks sequentially while enforcing a
 * token-bucket rate limit. Both the clock and sleep are injectable, so the
 * behaviour can be tested without real time passing.
 */
export class RateLimitedQueue {
  private readonly rate: number;
  private readonly capacity: number;
  private readonly maxSize: number;
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly log: Pick<Logger, 'warn' | 'error'>;

  private readonly tasks: Array<() => Promise<void>> = [];
  private tokens: number;
  private lastRefill: number;
  private running = false;
  private idleResolvers: Array<() => void> = [];

  constructor(options: RateLimitedQueueOptions) {
    if (!(options.maxPerSecond > 0)) {
      throw new Error('RateLimitedQueue: maxPerSecond must be > 0');
    }
    if (!(options.maxSize > 0)) {
      throw new Error('RateLimitedQueue: maxSize must be > 0');
    }

    this.rate = options.maxPerSecond;
    this.capacity = Math.max(1, Math.floor(options.maxPerSecond));
    this.maxSize = options.maxSize;
    this.now = options.now ?? Date.now;
    this.sleep =
      options.sleep ??
      ((ms) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
    this.log = options.logger ?? defaultLogger;

    this.tokens = this.capacity;
    this.lastRefill = this.now();
  }

  /**
   * Adds a task to the queue.
   * Returns `false` (and drops the task) when the queue is already full.
   */
  enqueue(task: () => Promise<void>): boolean {
    if (this.tasks.length >= this.maxSize) {
      this.log.warn(
        { queueSize: this.tasks.length, maxSize: this.maxSize },
        'RateLimitedQueue is full, dropping task',
      );
      return false;
    }

    this.tasks.push(task);
    void this.pump();
    return true;
  }

  /** Number of tasks currently waiting (excludes the one being executed). */
  size(): number {
    return this.tasks.length;
  }

  /** Resolves once the queue has drained and no task is running. */
  whenIdle(): Promise<void> {
    if (!this.running && this.tasks.length === 0) {
      return Promise.resolve();
    }
    return new Promise<void>((resolve) => {
      this.idleResolvers.push(resolve);
    });
  }

  /** Waits until all queued tasks have been processed (test helper). */
  async drain(): Promise<void> {
    await this.whenIdle();
  }

  /** Refills the token bucket based on elapsed wall-clock time. */
  private refill(): void {
    const now = this.now();
    const elapsedSeconds = (now - this.lastRefill) / 1000;
    if (elapsedSeconds > 0) {
      this.tokens = Math.min(
        this.capacity,
        this.tokens + elapsedSeconds * this.rate,
      );
      this.lastRefill = now;
    }
  }

  /** Blocks until a token is available, then consumes it. */
  private async acquire(): Promise<void> {
    this.refill();
    while (this.tokens < 1) {
      const missing = 1 - this.tokens;
      const waitMs = Math.max(1, Math.ceil((missing / this.rate) * 1000));
      await this.sleep(waitMs);
      this.refill();
    }
    this.tokens -= 1;
  }

  /** Sequential execution loop. */
  private async pump(): Promise<void> {
    if (this.running) {
      return;
    }
    this.running = true;

    try {
      while (this.tasks.length > 0) {
        await this.acquire();
        const task = this.tasks.shift();
        if (!task) {
          break;
        }
        try {
          await task();
        } catch (error) {
          this.log.error({ err: error }, 'RateLimitedQueue task failed');
        }
      }
    } finally {
      this.running = false;
      if (this.tasks.length === 0) {
        this.resolveIdle();
      }
    }
  }

  private resolveIdle(): void {
    if (this.idleResolvers.length === 0) {
      return;
    }
    const resolvers = this.idleResolvers;
    this.idleResolvers = [];
    for (const resolve of resolvers) {
      resolve();
    }
  }
}
