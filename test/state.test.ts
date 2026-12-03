import { describe, expect, it, vi } from 'vitest';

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
    count: 2,
    list: ['Steve', 'Alex'],
  },
  software: {
    id: 'vanilla',
    name: 'Vanilla',
    version: '1.21',
  },
};

describe('ServerState', () => {
  it('derives TPS from the average tick time', () => {
    const state = new ServerState();

    state.updateTick({ averageTickTime: 50 });
    expect(state.get().tps).toBe(20);
    expect(state.get().mspt).toBe(50);

    state.updateTick({ averageTickTime: 100 });
    expect(state.get().tps).toBe(10);
    expect(state.get().mspt).toBe(100);
  });

  it('caps TPS at 20 even for very small tick times', () => {
    const state = new ServerState();
    state.updateTick({ averageTickTime: 1 });
    expect(state.get().tps).toBe(20);
  });

  it('stores memory stats', () => {
    const state = new ServerState();
    state.updateStats({ memory: { percent: 42.5, usage: 1234 } });

    expect(state.get().memoryPercent).toBe(42.5);
    expect(state.get().memoryUsageBytes).toBe(1234);
  });

  it('tracks online status from the server info', () => {
    const state = new ServerState();
    expect(state.isOnline()).toBe(false);

    state.updateInfo(INFO);
    expect(state.isOnline()).toBe(true);
    expect(state.get().info?.name).toBe('Test Server');

    state.updateInfo({ ...INFO, status: 0 });
    expect(state.isOnline()).toBe(false);
  });

  it('tracks websocket connectivity', () => {
    const state = new ServerState();
    expect(state.get().wsConnected).toBe(false);

    state.setWsConnected(true);
    expect(state.get().wsConnected).toBe(true);

    state.setWsConnected(false);
    expect(state.get().wsConnected).toBe(false);
  });

  it('updates updatedAt on every event', () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date(1_000));
      const state = new ServerState();
      expect(state.get().updatedAt).toBe(1_000);

      vi.setSystemTime(new Date(2_000));
      state.updateInfo(INFO);
      expect(state.get().updatedAt).toBe(2_000);

      vi.setSystemTime(new Date(3_000));
      state.updateTick({ averageTickTime: 50 });
      expect(state.get().updatedAt).toBe(3_000);

      vi.setSystemTime(new Date(4_000));
      state.updateStats({ memory: { percent: 1, usage: 1 } });
      expect(state.get().updatedAt).toBe(4_000);

      vi.setSystemTime(new Date(5_000));
      state.setWsConnected(true);
      expect(state.get().updatedAt).toBe(5_000);
    } finally {
      vi.useRealTimers();
    }
  });
});
