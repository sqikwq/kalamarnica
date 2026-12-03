import { describe, expect, it } from 'vitest';

import { RateLimitedQueue } from '../src/bridge/queue';

interface Clock {
  now: () => number;
  sleep: (ms: number) => Promise<void>;
  advance: (ms: number) => void;
}

function createClock(start = 0): Clock {
  let current = start;
  return {
    now: () => current,
    sleep: async (ms: number) => {
      current += ms;
    },
    advance: (ms: number) => {
      current += ms;
    },
  };
}

const silentLogger = {
  warn: () => undefined,
  error: () => undefined,
};

describe('RateLimitedQueue', () => {
  it('executes tasks in FIFO order', async () => {
    const clock = createClock();
    const queue = new RateLimitedQueue({
      maxPerSecond: 1000,
      maxSize: 100,
      now: clock.now,
      sleep: clock.sleep,
      logger: silentLogger,
    });

    const executed: number[] = [];
    for (let i = 0; i < 20; i += 1) {
      const accepted = queue.enqueue(async () => {
        executed.push(i);
      });
      expect(accepted).toBe(true);
    }

    await queue.drain();
    expect(executed).toEqual(Array.from({ length: 20 }, (_, i) => i));
  });

  it('enforces the rate limit using the injected clock', async () => {
    const clock = createClock();
    const queue = new RateLimitedQueue({
      maxPerSecond: 5,
      maxSize: 100,
      now: clock.now,
      sleep: clock.sleep,
      logger: silentLogger,
    });

    const timestamps: number[] = [];
    for (let i = 0; i < 6; i += 1) {
      queue.enqueue(async () => {
        timestamps.push(clock.now());
      });
    }

    await queue.drain();

    expect(timestamps).toHaveLength(6);
    // The bucket starts with 5 tokens, so the sixth task waits 200 ms.
    expect(timestamps.slice(0, 5)).toEqual([0, 0, 0, 0, 0]);
    expect(timestamps[5]).toBe(200);
  });

  it('drops new tasks when the queue is full', async () => {
    const clock = createClock();
    const queue = new RateLimitedQueue({
      maxPerSecond: 1,
      maxSize: 1,
      now: clock.now,
      sleep: clock.sleep,
      logger: silentLogger,
    });

    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });

    expect(queue.enqueue(async () => gate)).toBe(true);

    // Let the loop pick up the first task and block on the gate.
    await new Promise<void>((resolve) => setImmediate(resolve));

    expect(queue.enqueue(async () => undefined)).toBe(true);
    expect(queue.enqueue(async () => undefined)).toBe(false);

    release();
    await queue.drain();
    expect(queue.size()).toBe(0);
  });

  it('keeps processing after a task throws', async () => {
    const clock = createClock();
    const queue = new RateLimitedQueue({
      maxPerSecond: 1000,
      maxSize: 10,
      now: clock.now,
      sleep: clock.sleep,
      logger: silentLogger,
    });

    const executed: string[] = [];
    queue.enqueue(async () => {
      throw new Error('boom');
    });
    queue.enqueue(async () => {
      executed.push('after');
    });

    await queue.drain();
    expect(executed).toEqual(['after']);
  });

  it('resolves whenIdle immediately for an empty queue', async () => {
    const clock = createClock();
    const queue = new RateLimitedQueue({
      maxPerSecond: 5,
      maxSize: 10,
      now: clock.now,
      sleep: clock.sleep,
      logger: silentLogger,
    });

    await expect(queue.whenIdle()).resolves.toBeUndefined();
  });
});
