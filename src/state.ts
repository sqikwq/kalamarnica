import type { ServerInfo, ServerSnapshot } from './types';

/**
 * Live, mutable view of the Minecraft server.
 *
 * Every websocket event updates the snapshot in place (a new immutable object
 * is stored each time), so consumers can safely keep a reference between
 * renders while still observing fresh data on the next {@link get} call.
 */
export class ServerState {
  private snapshot: ServerSnapshot = {
    wsConnected: false,
    updatedAt: Date.now(),
  };

  /** Replaces the server object (status, players, software, ...). */
  updateInfo(info: ServerInfo): void {
    this.snapshot = {
      ...this.snapshot,
      info,
      updatedAt: Date.now(),
    };
  }

  /**
   * Records a tick sample. exaroton reports the average tick time in
   * milliseconds; TPS is derived from it and capped at 20.
   */
  updateTick({ averageTickTime }: { averageTickTime: number }): void {
    const mspt = averageTickTime;
    const tps = Math.min(20, 1000 / Math.max(averageTickTime, 50));
    this.snapshot = {
      ...this.snapshot,
      tps,
      mspt,
      updatedAt: Date.now(),
    };
  }

  /** Records a memory stats sample. */
  updateStats({
    memory,
  }: {
    memory: { percent: number; usage: number };
  }): void {
    this.snapshot = {
      ...this.snapshot,
      memoryPercent: memory.percent,
      memoryUsageBytes: memory.usage,
      updatedAt: Date.now(),
    };
  }

  /** Tracks the websocket transport state. */
  setWsConnected(connected: boolean): void {
    this.snapshot = {
      ...this.snapshot,
      wsConnected: connected,
      updatedAt: Date.now(),
    };
  }

  /** Current immutable snapshot. */
  get(): Readonly<ServerSnapshot> {
    return this.snapshot;
  }

  /** True when the Minecraft server reports status `ONLINE` (code 1). */
  isOnline(): boolean {
    return this.snapshot.info?.status === 1;
  }
}
