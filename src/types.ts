/**
 * Shared domain types used across the bot.
 */

/** exaroton numeric server status code. */
export type ServerStatusCode = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10;

/** Human readable names for every exaroton server status code. */
export const SERVER_STATUS_NAMES: Record<ServerStatusCode, string> = {
  0: 'OFFLINE',
  1: 'ONLINE',
  2: 'STARTING',
  3: 'STOPPING',
  4: 'RESTARTING',
  5: 'SAVING',
  6: 'LOADING',
  7: 'CRASHED',
  8: 'PENDING',
  9: 'TRANSFERRING',
  10: 'PREPARING',
};

/** Subset of the exaroton server object that the bot relies on. */
export interface ServerInfo {
  id: string;
  name: string;
  address: string;
  motd: string;
  status: ServerStatusCode;
  players: {
    max: number;
    count: number;
    list: string[];
  };
  software?: {
    id: string;
    name: string;
    version: string;
    type?: string;
    launcher?: string | null;
  };
  host?: string | null;
  port?: number | null;
  region?: string;
}

/** Aggregated live view of the server, assembled from websocket streams. */
export interface ServerSnapshot {
  info?: ServerInfo;
  tps?: number;
  mspt?: number;
  memoryPercent?: number;
  memoryUsageBytes?: number;
  wsConnected: boolean;
  updatedAt: number;
}
