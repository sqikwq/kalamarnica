import { describe, expect, it, vi } from 'vitest';

vi.mock('../src/logger', async () => {
  const { default: pino } = await import('pino');
  const silent = pino({ level: 'silent' });
  return { logger: silent, createLogger: () => silent };
});

import { ExarotonApiError, ExarotonRest } from '../src/exaroton/rest';

interface RecordedCall {
  url: string;
  init: RequestInit;
}

function jsonResponse(
  body: unknown,
  status = 200,
  headers: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

function createRest(
  handler: (call: RecordedCall, index: number) => Response | Promise<Response>,
): { rest: ExarotonRest; calls: RecordedCall[] } {
  const calls: RecordedCall[] = [];
  const fetchImpl = (async (input: unknown, init?: RequestInit) => {
    const call: RecordedCall = { url: String(input), init: init ?? {} };
    calls.push(call);
    return handler(call, calls.length);
  }) as unknown as typeof fetch;

  const rest = new ExarotonRest('secret-token', 'srv1', {
    fetchImpl,
    sleep: async () => undefined,
  });

  return { rest, calls };
}

function header(call: RecordedCall, name: string): string | undefined {
  const headers = call.init.headers as Record<string, string> | undefined;
  return headers?.[name];
}

describe('ExarotonRest', () => {
  it('builds the URL, sends auth headers and unwraps the envelope', async () => {
    const { rest, calls } = createRest(() =>
      jsonResponse({ success: true, error: null, data: { id: 'srv1', name: 'MC' } }),
    );

    const server = await rest.getServer();

    expect(server).toEqual({ id: 'srv1', name: 'MC' });
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe('https://api.exaroton.com/v1/servers/srv1/');
    expect(calls[0].init.method).toBe('GET');
    expect(header(calls[0], 'Authorization')).toBe('Bearer secret-token');
    expect(header(calls[0], 'Accept')).toBe('application/json');
  });

  it('throws when the envelope reports failure', async () => {
    const { rest } = createRest(() =>
      jsonResponse({ success: false, error: 'invalid token', data: null }),
    );

    await expect(rest.getServer()).rejects.toBeInstanceOf(ExarotonApiError);
    await expect(rest.getServer()).rejects.toThrow(/invalid token/);
  });

  it('honours Retry-After on 429 and succeeds on retry', async () => {
    const { rest, calls } = createRest((_call, index) => {
      if (index === 1) {
        return jsonResponse(
          { success: false, error: 'rate limited' },
          429,
          { 'retry-after': '0' },
        );
      }
      return jsonResponse({ success: true, data: { id: 'srv1' } });
    });

    const server = await rest.getServer();

    expect(server).toEqual({ id: 'srv1' });
    expect(calls).toHaveLength(2);
  });

  it('caps Retry-After at 10s and retries 429 only twice by default', async () => {
    const waits: number[] = [];
    let calls = 0;
    const fetchImpl = (async () => {
      calls += 1;
      return jsonResponse(
        { success: false, error: 'rate limited' },
        429,
        { 'retry-after': '120' },
      );
    }) as unknown as typeof fetch;

    const rest = new ExarotonRest('secret-token', 'srv1', {
      fetchImpl,
      sleep: async (ms) => {
        waits.push(ms);
      },
    });

    await expect(rest.getServer()).rejects.toBeInstanceOf(ExarotonApiError);
    expect(calls).toBe(3);
    expect(waits).toEqual([10_000, 10_000]);
  });

  it('retries 5xx responses', async () => {
    const { rest, calls } = createRest((_call, index) => {
      if (index === 1) {
        return jsonResponse({ success: false, error: 'boom' }, 500);
      }
      return jsonResponse({ success: true, data: { id: 'srv1' } });
    });

    await expect(rest.getServer()).resolves.toEqual({ id: 'srv1' });
    expect(calls).toHaveLength(2);
  });

  it('sends a JSON body for executeCommand', async () => {
    const { rest, calls } = createRest(() =>
      jsonResponse({ success: true, data: null }),
    );

    await rest.executeCommand('say hello');

    expect(calls[0].url).toBe(
      'https://api.exaroton.com/v1/servers/srv1/command/',
    );
    expect(calls[0].init.method).toBe('POST');
    expect(header(calls[0], 'Content-Type')).toBe('application/json');
    expect(JSON.parse(calls[0].init.body as string)).toEqual({
      command: 'say hello',
    });
  });

  it('falls back to POST when start returns 405', async () => {
    const { rest, calls } = createRest((_call, index) => {
      if (index === 1) {
        return jsonResponse({ success: false, error: 'method not allowed' }, 405);
      }
      return jsonResponse({ success: true, data: null });
    });

    await rest.startServer();

    expect(calls).toHaveLength(2);
    expect(calls[0].init.method).toBe('GET');
    expect(calls[1].init.method).toBe('POST');
  });

  it('returns the log content', async () => {
    const { rest } = createRest(() =>
      jsonResponse({ success: true, data: { content: 'line 1\nline 2' } }),
    );

    await expect(rest.getLog()).resolves.toBe('line 1\nline 2');
  });

  it('unwraps the RAM option', async () => {
    const { rest, calls } = createRest(() =>
      jsonResponse({ success: true, data: { ram: 4096 } }),
    );

    await expect(rest.getRam()).resolves.toBe(4096);
    expect(calls[0].url).toBe(
      'https://api.exaroton.com/v1/servers/srv1/options/ram/',
    );
  });

  it('throws a network error after exhausting retries', async () => {
    const fetchImpl = (() => {
      throw new TypeError('network down');
    }) as unknown as typeof fetch;

    const rest = new ExarotonRest('secret-token', 'srv1', {
      fetchImpl,
      sleep: async () => undefined,
    });

    await expect(rest.getServer()).rejects.toThrow(/network down/);
  });
});
