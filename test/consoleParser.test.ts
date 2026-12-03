import { describe, expect, it } from 'vitest';

import { parseConsoleLine } from '../src/minecraft/consoleParser';

const PREFIX = '[14:20:56] [Server thread/INFO]: ';
const TS = '14:20:56';

describe('parseConsoleLine', () => {
  it('parses a plain chat message with timestamp', () => {
    expect(parseConsoleLine(`${PREFIX}<Steve> hello world`)).toEqual({
      type: 'chat',
      player: 'Steve',
      message: 'hello world',
      timestamp: TS,
    });
  });

  it('parses a [Not Secure] chat message', () => {
    expect(parseConsoleLine(`${PREFIX}[Not Secure] <Alex_99> hi there`)).toEqual({
      type: 'chat',
      player: 'Alex_99',
      message: 'hi there',
      timestamp: TS,
    });
  });

  it('supports underscores in usernames', () => {
    expect(parseConsoleLine(`${PREFIX}<Cool_Player_1> gg`)).toMatchObject({
      type: 'chat',
      player: 'Cool_Player_1',
      message: 'gg',
    });
  });

  it('keeps angle brackets inside the message body', () => {
    expect(parseConsoleLine(`${PREFIX}<Steve> use <item> now`)).toMatchObject({
      type: 'chat',
      player: 'Steve',
      message: 'use <item> now',
    });
  });

  it('parses a bare chat line without the vanilla prefix', () => {
    expect(parseConsoleLine('<Steve> hi')).toEqual({
      type: 'chat',
      player: 'Steve',
      message: 'hi',
    });
  });

  it('parses a join message', () => {
    expect(parseConsoleLine(`${PREFIX}Steve joined the game`)).toEqual({
      type: 'join',
      player: 'Steve',
      timestamp: TS,
    });
  });

  it('parses a leave message', () => {
    expect(parseConsoleLine(`${PREFIX}Steve left the game`)).toEqual({
      type: 'leave',
      player: 'Steve',
      timestamp: TS,
    });
  });

  it('parses a death by a mob', () => {
    expect(parseConsoleLine(`${PREFIX}Steve was slain by Zombie`)).toEqual({
      type: 'death',
      player: 'Steve',
      cause: 'was slain by Zombie',
      timestamp: TS,
    });
  });

  it('parses a fall death', () => {
    expect(parseConsoleLine(`${PREFIX}Alex fell from a high place`)).toEqual({
      type: 'death',
      player: 'Alex',
      cause: 'fell from a high place',
      timestamp: TS,
    });
  });

  it('parses a drowning death', () => {
    expect(parseConsoleLine(`${PREFIX}Notch_99 drowned`)).toEqual({
      type: 'death',
      player: 'Notch_99',
      cause: 'drowned',
      timestamp: TS,
    });
  });

  it('parses an explosion death', () => {
    expect(parseConsoleLine(`${PREFIX}Steve was blown up by Creeper`)).toMatchObject({
      type: 'death',
      player: 'Steve',
      cause: 'was blown up by Creeper',
    });
  });

  it('parses a starvation death', () => {
    expect(parseConsoleLine(`${PREFIX}Alex starved to death`)).toMatchObject({
      type: 'death',
      player: 'Alex',
      cause: 'starved to death',
    });
  });

  it('parses an advancement', () => {
    expect(parseConsoleLine(`${PREFIX}Steve has made the advancement [Stone Age]`)).toEqual({
      type: 'advancement',
      player: 'Steve',
      kind: 'advancement',
      detail: 'Stone Age',
      timestamp: TS,
    });
  });

  it('parses a goal', () => {
    expect(parseConsoleLine(`${PREFIX}Steve has reached the goal [Oh Shiny]`)).toEqual({
      type: 'advancement',
      player: 'Steve',
      kind: 'goal',
      detail: 'Oh Shiny',
      timestamp: TS,
    });
  });

  it('parses a challenge', () => {
    expect(
      parseConsoleLine(`${PREFIX}Steve has completed the challenge [Free the End]`),
    ).toEqual({
      type: 'advancement',
      player: 'Steve',
      kind: 'challenge',
      detail: 'Free the End',
      timestamp: TS,
    });
  });

  it('ignores mod log lines without a vanilla prefix', () => {
    expect(parseConsoleLine('[SomeMod] Loading config...')).toBeNull();
  });

  it('strips ANSI colour codes before parsing', () => {
    expect(
      parseConsoleLine(`\x1b[32m${PREFIX}<Steve> coloured\x1b[0m`),
    ).toMatchObject({
      type: 'chat',
      player: 'Steve',
      message: 'coloured',
    });
  });

  it('returns null for an empty line', () => {
    expect(parseConsoleLine('')).toBeNull();
    expect(parseConsoleLine('   ')).toBeNull();
  });

  it('classifies unhandled prefixed lines as other', () => {
    expect(parseConsoleLine(`${PREFIX}[Server] test`)).toEqual({
      type: 'other',
      body: '[Server] test',
      timestamp: TS,
    });
  });

  describe('Forge log format', () => {
    const FORGE_PREFIX =
      '[14:20:56] [Server thread/INFO] [net.minecraft.server.MinecraftServer/]: ';

    it('parses chat lines with an extra bracketed logger group', () => {
      expect(parseConsoleLine(`${FORGE_PREFIX}<Steve> hi`)).toEqual({
        type: 'chat',
        player: 'Steve',
        message: 'hi',
        timestamp: TS,
      });
    });

    it('parses join lines with an extra bracketed logger group', () => {
      expect(parseConsoleLine(`${FORGE_PREFIX}Steve joined the game`)).toEqual({
        type: 'join',
        player: 'Steve',
        timestamp: TS,
      });
    });

    it('classifies mod errors as other', () => {
      expect(
        parseConsoleLine(
          `${FORGE_PREFIX}ERROR java.lang.RuntimeException: mod boom`,
        ),
      ).toEqual({
        type: 'other',
        body: 'ERROR java.lang.RuntimeException: mod boom',
        timestamp: TS,
      });
    });

    it('still treats a bracketed body as other, not a prefix group', () => {
      expect(parseConsoleLine(`${PREFIX}[Server] test`)).toEqual({
        type: 'other',
        body: '[Server] test',
        timestamp: TS,
      });
    });
  });
});
