import { afterEach, describe, expect, it, vi } from 'vitest';
import { Hono } from 'hono';
import { requestContext } from './http.js';
import { rateLimit } from './rate-limit.js';

afterEach(() => vi.restoreAllMocks());

function createApp() {
  const app = new Hono();
  app.use('*', requestContext());
  app.post('/limited', rateLimit({ binding: 'LIMITER', retryAfterSeconds: 60 }), (c) =>
    c.text('passed'),
  );
  return app;
}

const call = (limiter, ip = '192.0.2.7') =>
  createApp().request(
    'http://localhost/limited',
    { method: 'POST', headers: ip ? { 'CF-Connecting-IP': ip } : {} },
    { LIMITER: limiter },
  );

describe('rateLimit', () => {
  it('uses the visitor IP address as the key and lets the request through', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const limiter = { limit: vi.fn().mockResolvedValue({ success: true }) };

    const response = await call(limiter);

    expect(await response.text()).toBe('passed');
    expect(limiter.limit).toHaveBeenCalledWith({ key: '192.0.2.7' });
  });

  it('groups requests without an IP address under one key', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const limiter = { limit: vi.fn().mockResolvedValue({ success: true }) };

    await call(limiter, null);

    expect(limiter.limit).toHaveBeenCalledWith({ key: 'unknown' });
  });

  it('stops the request with 429, Retry-After and no IP address in the log', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const limiter = { limit: vi.fn().mockResolvedValue({ success: false }) };

    const response = await call(limiter);

    expect(response.status).toBe(429);
    expect(response.headers.get('Retry-After')).toBe('60');
    expect(await response.json()).toMatchObject({ code: 'RATE_LIMITED', status: 429 });
    const output = log.mock.calls.map(([line]) => line).join('\n');
    expect(output).toContain('"outcome":"rate_limited"');
    expect(output).not.toContain('192.0.2.7');
  });

  it('uses its own key and its own answer when the route sets them', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const limiter = { limit: vi.fn().mockResolvedValue({ success: false }) };
    const app = new Hono();
    app.use('*', requestContext());
    const options = { keyOf: () => 'user-1', onRejected: (c, reason) => c.redirect(`/?${reason}`) };
    app.get('/page', rateLimit({ binding: 'LIMITER', ...options }), (c) => c.text('passed'));

    const response = await app.request('http://localhost/page', {}, { LIMITER: limiter });

    expect(limiter.limit).toHaveBeenCalledWith({ key: 'user-1' });
    expect(response.headers.get('Location')).toBe('/?rate_limited');
  });

  it('fails closed with 503 when the limiter itself fails', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {});
    const limiter = { limit: vi.fn().mockRejectedValue(new Error('limiter down')) };

    const response = await call(limiter);

    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ code: 'MODEL_UNAVAILABLE' });
    expect(errorLog).toHaveBeenCalledWith(expect.stringContaining('rate_limit.failed'));
  });
});
