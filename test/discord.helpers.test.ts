import { PermissionFlagsBits } from 'discord.js';
import { describe, expect, it } from 'vitest';

import {
  buildAvatarUrl,
  DedupeCache,
  escapeDiscordMarkdown,
  formatForMinecraft,
  shouldRelayConsoleLine,
  toCodeBlock,
} from '../src/discord/chatBridge';
import {
  formatPlayerList,
  isValidPlayerName,
} from '../src/discord/commands/whitelist';
import { Cooldown } from '../src/discord/commands/types';
import {
  hasAdminRole,
  type AdminMemberLike,
} from '../src/discord/permissions';
import { MAX_CHAT_LENGTH } from '../src/minecraft/tellraw';

describe('formatForMinecraft', () => {
  it('strips Minecraft formatting codes and newlines', () => {
    expect(formatForMinecraft('§aHello §lWorld§r\r\nnext')).toBe(
      'Hello World next',
    );
  });

  it('truncates long text to the chat limit', () => {
    const result = formatForMinecraft('a'.repeat(300));
    expect(result).toHaveLength(MAX_CHAT_LENGTH);
  });

  it('appends the attachment counter with correct Polish plural', () => {
    expect(formatForMinecraft('hello', 2)).toBe(
      'hello [2 załączniki]',
    );
    expect(formatForMinecraft('hello', 1)).toBe(
      'hello [1 załącznik]',
    );
    expect(formatForMinecraft('hello', 5)).toBe(
      'hello [5 załączników]',
    );
  });

  it('keeps the total length within the limit when attachments are added', () => {
    const result = formatForMinecraft('a'.repeat(300), 2);
    expect(result.length).toBeLessThanOrEqual(MAX_CHAT_LENGTH);
    expect(result.endsWith('[2 załączniki]')).toBe(true);
  });
});

describe('buildAvatarUrl', () => {
  it('replaces and URL-encodes the player placeholder', () => {
    expect(
      buildAvatarUrl('https://mc-heads.net/avatar/{player}/64', 'Steve_123'),
    ).toBe('https://mc-heads.net/avatar/Steve_123/64');

    expect(
      buildAvatarUrl('https://example.test/{player}', 'A B'),
    ).toBe('https://example.test/A%20B');
  });

  it('leaves templates without a placeholder untouched', () => {
    expect(buildAvatarUrl('https://example.test/avatar', 'Steve')).toBe(
      'https://example.test/avatar',
    );
  });
});

describe('DedupeCache', () => {
  it('drops duplicates until the TTL expires', () => {
    let now = 0;
    const cache = new DedupeCache({
      ttlMs: 5_000,
      maxEntries: 200,
      now: () => now,
    });

    expect(cache.check('Steve:hello')).toBe(false);
    expect(cache.check('Steve:hello')).toBe(true);

    now = 4_999;
    expect(cache.check('Steve:hello')).toBe(true);

    now = 5_000;
    expect(cache.check('Steve:hello')).toBe(false);
  });

  it('evicts the oldest entries once the capacity is exceeded', () => {
    const cache = new DedupeCache({
      ttlMs: 60_000,
      maxEntries: 2,
      now: () => 0,
    });

    cache.check('a');
    cache.check('b');
    cache.check('c');

    expect(cache.size()).toBe(2);
    expect(cache.check('a')).toBe(false);
  });
});

describe('shouldRelayConsoleLine', () => {
  it('matches warnings, errors and exceptions', () => {
    expect(shouldRelayConsoleLine('[Server thread/ERROR]: boom')).toBe(
      true,
    );
    expect(shouldRelayConsoleLine('[Server thread/WARN]: careful')).toBe(
      true,
    );
    expect(shouldRelayConsoleLine('java.lang.Exception: nope')).toBe(true);
    expect(shouldRelayConsoleLine('Server crash detected')).toBe(true);
    expect(shouldRelayConsoleLine('SEVERE: failure')).toBe(true);
  });

  it('matches the server-ready banner', () => {
    expect(shouldRelayConsoleLine('Done (12.345s)! For help, type "help"')).toBe(
      true,
    );
  });

  it('ignores unrelated log lines', () => {
    expect(
      shouldRelayConsoleLine('Steve joined the game'),
    ).toBe(false);
    expect(shouldRelayConsoleLine('Preparing spawn area: 10%')).toBe(
      false,
    );
  });
});

describe('isValidPlayerName', () => {
  it('accepts valid Minecraft usernames', () => {
    expect(isValidPlayerName('Steve')).toBe(true);
    expect(isValidPlayerName('Steve_123')).toBe(true);
    expect(isValidPlayerName('a')).toBe(true);
    expect(isValidPlayerName('a'.repeat(16))).toBe(true);
  });

  it('rejects invalid usernames', () => {
    expect(isValidPlayerName('')).toBe(false);
    expect(isValidPlayerName('a'.repeat(17))).toBe(false);
    expect(isValidPlayerName('Steve Smith')).toBe(false);
    expect(isValidPlayerName('Steve-123')).toBe(false);
    expect(isValidPlayerName('§aSteve')).toBe(false);
  });
});

describe('formatPlayerList', () => {
  it('joins short lists', () => {
    expect(formatPlayerList([])).toBe('—');
    expect(formatPlayerList(['Steve', 'Alex'])).toBe('Steve, Alex');
  });

  it('truncates long lists and reports the omitted count', () => {
    const players = Array.from({ length: 400 }, (_, i) => `Player_${i}`);
    const rendered = formatPlayerList(players);
    expect(rendered.length).toBeLessThanOrEqual(1_550);
    expect(rendered).toContain('… i ');
    expect(rendered).toContain('więcej');
  });
});

describe('Cooldown', () => {
  it('releases a consumed slot even when the clock starts at zero', () => {
    let now = 0;
    const cooldown = new Cooldown(60_000, () => now);

    expect(cooldown.tryAcquire().ok).toBe(true);
    expect(cooldown.tryAcquire().ok).toBe(false);

    cooldown.release();
    expect(cooldown.tryAcquire().ok).toBe(true);

    now = 30_000;
    expect(cooldown.tryAcquire().ok).toBe(false);
  });
});

describe('hasAdminRole', () => {
  const noRole: AdminMemberLike = {
    roles: { cache: { has: () => false } },
    permissions: { has: () => false },
  };

  it('accepts members holding the configured admin role', () => {
    const member: AdminMemberLike = {
      roles: { cache: { has: (id) => id === 'admin-role' } },
      permissions: { has: () => false },
    };
    expect(hasAdminRole(member, 'admin-role')).toBe(true);
    expect(hasAdminRole(member, 'other-role')).toBe(false);
  });

  it('accepts members with the Administrator permission', () => {
    const member: AdminMemberLike = {
      roles: { cache: { has: () => false } },
      permissions: {
        has: (flag) => flag === PermissionFlagsBits.Administrator,
      },
    };
    expect(hasAdminRole(member, 'admin-role')).toBe(true);
  });

  it('handles raw API members with role arrays and bitfields', () => {
    const member: AdminMemberLike = {
      roles: ['admin-role'],
      permissions: '0',
    };
    expect(hasAdminRole(member, 'admin-role')).toBe(true);
    expect(hasAdminRole(member, 'other-role')).toBe(false);

    const administrator: AdminMemberLike = {
      roles: [],
      permissions: String(PermissionFlagsBits.Administrator),
    };
    expect(hasAdminRole(administrator, 'admin-role')).toBe(true);
  });

  it('rejects members without the role or permission', () => {
    expect(hasAdminRole(noRole, 'admin-role')).toBe(false);
    expect(hasAdminRole(null, 'admin-role')).toBe(false);
    expect(hasAdminRole(undefined, 'admin-role')).toBe(false);
  });
});

describe('escapeDiscordMarkdown', () => {
  it('escapes characters that would otherwise format text', () => {
    expect(escapeDiscordMarkdown('**bold** _x_')).toBe(
      '\\*\\*bold\\*\\* \\_x\\_',
    );
  });
});

describe('toCodeBlock', () => {
  it('truncates and fences console output', () => {
    const block = toCodeBlock('x'.repeat(2_000), 1_800);
    expect(block.startsWith('```\n')).toBe(true);
    expect(block.endsWith('\n```')).toBe(true);
    expect(block).not.toContain('x'.repeat(1_801));
  });
});
