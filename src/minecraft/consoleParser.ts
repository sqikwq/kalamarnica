/**
 * Parser for raw Minecraft server console lines.
 *
 * Typical vanilla line:
 *   [14:20:56] [Server thread/INFO]: <Steve> hello
 */

export type ParsedLine =
  | { type: 'chat'; player: string; message: string; timestamp?: string }
  | { type: 'join'; player: string; timestamp?: string }
  | { type: 'leave'; player: string; timestamp?: string }
  | { type: 'death'; player: string; cause: string; timestamp?: string }
  | {
      type: 'advancement';
      player: string;
      kind: 'advancement' | 'goal' | 'challenge' | 'recipe';
      detail: string;
      timestamp?: string;
    }
  | { type: 'other'; body: string; timestamp?: string };

/**
 * Matches `[HH:MM:SS]` followed by one or more bracketed groups and a colon.
 * Vanilla uses `[Thread/LEVEL]: body`, while Forge appends another logger
 * group, e.g. `[Thread/INFO] [net.minecraft.server.MinecraftServer/]: body`.
 */
const PREFIX_RE =
  /^\[(\d{2}:\d{2}:\d{2})\](?:\s*\[[^\]]+\])+\s*:\s?(.*)$/;

/** Matches an optional `[Not Secure]` marker followed by `<Nick> message`. */
const CHAT_RE = /^(?:\[Not Secure\]\s*)?<([^<>\s]{1,32})>\s?(.*)$/;

/** Matches `Nick joined the game` / `Nick left the game`. */
const JOIN_LEAVE_RE = /^(\S{1,32})\s+(joined|left) the game\s*$/;

/** Matches `Nick <advancement sentence> [detail]`. */
const ADVANCEMENT_RE =
  /^(\S{1,32})\s+has (made the advancement|reached the goal|completed the challenge|discovered the recipe)\s+\[(.*)\]\s*$/;

/** Death heuristics, ordered longest-first to avoid prefix collisions. */
const DEATH_PHRASES = [
  'was poked to death',
  'experienced kinetic energy',
  'hit the ground too hard',
  'fell out of the world',
  'tried to swim in lava',
  'was struck by lightning',
  'suffocated in a wall',
  'was blown up by',
  'starved to death',
  'burned to death',
  'withered away',
  'walked into fire',
  'froze to death',
  'was slain by',
  'was shot by',
  'was killed by',
  'was impaled',
  'blew up',
  'drowned',
  'fell from',
  'died',
].sort((a, b) => b.length - a.length);

const ADVANCEMENT_KIND: Record<string, 'advancement' | 'goal' | 'challenge' | 'recipe'> = {
  'made the advancement': 'advancement',
  'reached the goal': 'goal',
  'completed the challenge': 'challenge',
  'discovered the recipe': 'recipe',
};

/**
 * Removes ANSI escape sequences (including colour codes) and stray control
 * characters such as `\r`.
 */
function cleanLine(line: string): string {
  return line
    // CSI sequences: ESC [ ... final byte.
    .replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '')
    // Any remaining ESC-prefixed sequences.
    .replace(/\x1b[@-_]/g, '')
    // Control characters except tab.
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '');
}

/** Splits a line into its timestamp and body. */
function splitPrefix(line: string): { timestamp?: string; body: string } {
  const match = PREFIX_RE.exec(line);
  if (match) {
    return { timestamp: match[1], body: match[2].trim() };
  }
  return { body: line.trim() };
}

/** Attempts to classify a body that is not a chat message. */
function classifyBody(
  body: string,
  timestamp?: string,
): ParsedLine | null {
  const joinLeave = JOIN_LEAVE_RE.exec(body);
  if (joinLeave) {
    const [, player, verb] = joinLeave;
    return verb === 'joined'
      ? { type: 'join', player, timestamp }
      : { type: 'leave', player, timestamp };
  }

  const advancement = ADVANCEMENT_RE.exec(body);
  if (advancement) {
    const [, player, phrase, detail] = advancement;
    return {
      type: 'advancement',
      player,
      kind: ADVANCEMENT_KIND[phrase] ?? 'advancement',
      detail,
      timestamp,
    };
  }

  const death = parseDeath(body);
  if (death) {
    return { ...death, timestamp };
  }

  return null;
}

/** Detects a death message and extracts the player and the cause. */
function parseDeath(
  body: string,
): { type: 'death'; player: string; cause: string } | null {
  const spaceIndex = body.indexOf(' ');
  if (spaceIndex <= 0) {
    return null;
  }
  const player = body.slice(0, spaceIndex);
  if (!isValidPlayer(player)) {
    return null;
  }
  const cause = body.slice(spaceIndex + 1).trim();
  for (const phrase of DEATH_PHRASES) {
    if (cause === phrase || cause.startsWith(`${phrase} `)) {
      return { type: 'death', player, cause };
    }
  }
  return null;
}

function isValidPlayer(player: string): boolean {
  return player.length >= 1 && player.length <= 32 && !/[\s<>]/.test(player);
}

/**
 * Parses a single raw console line.
 *
 * Returns `null` for empty lines and for unstructured output (e.g. mod logs
 * without the vanilla `[time] [thread/level]:` prefix) that cannot be
 * classified, unless it still looks like a bare chat message `<Nick> text`.
 */
export function parseConsoleLine(line: string): ParsedLine | null {
  if (typeof line !== 'string') {
    return null;
  }

  const cleaned = cleanLine(line);
  if (cleaned.trim() === '') {
    return null;
  }

  const { timestamp, body } = splitPrefix(cleaned);
  if (body === '') {
    return null;
  }

  const chat = CHAT_RE.exec(body);
  if (chat) {
    return {
      type: 'chat',
      player: chat[1],
      message: chat[2],
      timestamp,
    };
  }

  // Lines without the vanilla prefix are only accepted when they look like
  // bare chat; otherwise they are treated as unparseable noise.
  if (timestamp === undefined) {
    return null;
  }

  const classified = classifyBody(body, timestamp);
  if (classified) {
    return classified;
  }

  return { type: 'other', body, timestamp };
}
