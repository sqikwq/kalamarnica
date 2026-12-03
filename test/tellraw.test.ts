import { describe, expect, it } from 'vitest';

import {
  MAX_CHAT_LENGTH,
  buildSayCommand,
  buildTellrawCommand,
  sanitizeMinecraftText,
} from '../src/minecraft/tellraw';

function parseTellraw(command: string): Array<{ text: string; color?: string }> {
  const prefix = 'tellraw @a ';
  expect(command.startsWith(prefix)).toBe(true);
  return JSON.parse(command.slice(prefix.length));
}

describe('sanitizeMinecraftText', () => {
  it('removes section colour codes', () => {
    expect(sanitizeMinecraftText('§aHello §lWorld§r')).toBe('Hello World');
  });

  it('replaces newlines with spaces and drops carriage returns', () => {
    expect(sanitizeMinecraftText('line1\r\nline2\nline3')).toBe('line1 line2 line3');
  });

  it('truncates to MAX_CHAT_LENGTH characters', () => {
    const result = sanitizeMinecraftText('a'.repeat(300));
    expect(result).toHaveLength(MAX_CHAT_LENGTH);
  });

  it('trims surrounding whitespace', () => {
    expect(sanitizeMinecraftText('  hi  ')).toBe('hi');
  });

  it('does not split a surrogate pair when truncating', () => {
    const result = sanitizeMinecraftText(
      `${'a'.repeat(MAX_CHAT_LENGTH - 1)}😀`,
    );
    expect(result).toBe('a'.repeat(MAX_CHAT_LENGTH - 1));
    const last = result.charCodeAt(result.length - 1);
    expect(last >= 0xd800 && last <= 0xdbff).toBe(false);
  });
});

describe('buildTellrawCommand', () => {
  it('produces valid JSON with the expected structure', () => {
    const command = buildTellrawCommand('[Discord]', 'Steve', 'hello');
    const components = parseTellraw(command);

    expect(components).toHaveLength(3);
    expect(components[0]).toEqual({ text: '[Discord] ', color: 'gray' });
    expect(components[1]).toEqual({ text: '<Steve>', color: 'aqua' });
    expect(components[2]).toEqual({ text: ': hello' });
  });

  it('escapes quotes and backslashes', () => {
    const text = 'He said "hi" \\o/';
    const components = parseTellraw(buildTellrawCommand('[Discord]', 'Steve', text));
    expect(components[2].text).toBe(`: ${text}`);
  });

  it('strips section codes from all components', () => {
    const components = parseTellraw(
      buildTellrawCommand('[§aDiscord]', 'St§beve', '§chi'),
    );
    expect(components[0].text).toBe('[Discord] ');
    expect(components[1].text).toBe('<Steve>');
    expect(components[2].text).toBe(': hi');
  });

  it('sanitizes player names by removing brackets', () => {
    const components = parseTellraw(
      buildTellrawCommand('[Discord]', 'St<e>ve', 'yo'),
    );
    expect(components[1].text).toBe('<Steve>');
  });

  it('truncates long chat text inside the tellraw payload', () => {
    const components = parseTellraw(
      buildTellrawCommand('[Discord]', 'Steve', 'x'.repeat(400)),
    );
    expect(components[2].text).toBe(`: ${'x'.repeat(MAX_CHAT_LENGTH)}`);
  });
});

describe('buildSayCommand', () => {
  it('prefixes and sanitizes the text', () => {
    expect(buildSayCommand('hello\nworld')).toBe('say hello world');
  });
});
