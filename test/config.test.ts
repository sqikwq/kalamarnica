import { describe, expect, it } from 'vitest';

import { ConfigError, loadConfig } from '../src/config';

const BASE_ENV: NodeJS.ProcessEnv = {
  DISCORD_TOKEN: 'discord-token',
  DISCORD_GUILD_ID: '111111111111111111',
  EXAROTON_TOKEN: 'exaroton-token',
  EXAROTON_SERVER_ID: 'server-id',
  CHAT_CHANNEL_ID: '222222222222222222',
  ADMIN_ROLE_ID: '333333333333333333',
};

describe('loadConfig', () => {
  it('throws a ConfigError listing every missing required variable', () => {
    const env: NodeJS.ProcessEnv = {};

    expect(() => loadConfig(env)).toThrow(ConfigError);
    try {
      loadConfig(env);
    } catch (error) {
      expect(error).toBeInstanceOf(ConfigError);
      const issues = (error as ConfigError).issues.join('\n');
      for (const name of [
        'DISCORD_TOKEN',
        'DISCORD_GUILD_ID',
        'EXAROTON_TOKEN',
        'EXAROTON_SERVER_ID',
        'CHAT_CHANNEL_ID',
        'ADMIN_ROLE_ID',
      ]) {
        expect(issues).toContain(name);
      }
    }
  });

  it('applies the documented defaults', () => {
    const config = loadConfig(BASE_ENV);

    expect(config.HEALTH_PORT).toBe(8080);
    expect(config.LOG_LEVEL).toBe('info');
    expect(config.MC_PREFIX).toBe('[Discord]');
    expect(config.AVATAR_URL_TEMPLATE).toBe(
      'https://mc-heads.net/avatar/{player}/64',
    );
    expect(config.CONSOLE_RELAY).toBe(true);
    expect(config.EVENT_FEED).toBe(true);
    expect(config.MAX_QUEUE_SIZE).toBe(100);
    expect(config.START_CHANNEL_ID).toBeUndefined();
    expect(config.HEALTHCHECKS_URL).toBeUndefined();
  });

  it('parses boolean environment variables strictly', () => {
    const config = loadConfig({
      ...BASE_ENV,
      CONSOLE_RELAY: 'false',
      EVENT_FEED: 'TRUE',
    });
    expect(config.CONSOLE_RELAY).toBe(false);
    expect(config.EVENT_FEED).toBe(true);

    expect(() => loadConfig({ ...BASE_ENV, CONSOLE_RELAY: 'yes' })).toThrow(
      /CONSOLE_RELAY/,
    );
  });

  it('coerces numeric environment variables', () => {
    const config = loadConfig({
      ...BASE_ENV,
      HEALTH_PORT: '9090',
      MAX_QUEUE_SIZE: '25',
    });
    expect(config.HEALTH_PORT).toBe(9090);
    expect(config.MAX_QUEUE_SIZE).toBe(25);

    expect(() => loadConfig({ ...BASE_ENV, HEALTH_PORT: 'not-a-number' })).toThrow(
      /HEALTH_PORT/,
    );
  });

  it('treats empty optional variables as undefined', () => {
    const config = loadConfig({
      ...BASE_ENV,
      START_CHANNEL_ID: '',
      HEALTHCHECKS_URL: '   ',
    });
    expect(config.START_CHANNEL_ID).toBeUndefined();
    expect(config.HEALTHCHECKS_URL).toBeUndefined();
  });

  it('accepts custom values', () => {
    const config = loadConfig({
      ...BASE_ENV,
      MC_PREFIX: '[MC]',
      LOG_LEVEL: 'debug',
      AVATAR_URL_TEMPLATE: 'https://example.com/{player}.png',
      HEALTHCHECKS_URL: 'https://hc-ping.com/abc',
    });
    expect(config.MC_PREFIX).toBe('[MC]');
    expect(config.LOG_LEVEL).toBe('debug');
    expect(config.AVATAR_URL_TEMPLATE).toBe('https://example.com/{player}.png');
    expect(config.HEALTHCHECKS_URL).toBe('https://hc-ping.com/abc');
  });

  it('trims MC_PREFIX and falls back to the default when blank', () => {
    expect(loadConfig({ ...BASE_ENV, MC_PREFIX: '  [MC]  ' }).MC_PREFIX).toBe(
      '[MC]',
    );
    expect(loadConfig({ ...BASE_ENV, MC_PREFIX: '   ' }).MC_PREFIX).toBe(
      '[Discord]',
    );
  });

  it('rejects an invalid log level', () => {
    expect(() => loadConfig({ ...BASE_ENV, LOG_LEVEL: 'verbose' })).toThrow(
      /LOG_LEVEL/,
    );
  });
});
