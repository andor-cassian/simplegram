import { afterEach, describe, expect, it, vi } from 'vitest';
import { Hono } from 'hono';
import { handleUnexpectedError, requestContext } from './http.js';

afterEach(() => vi.restoreAllMocks());

describe('handleUnexpectedError', () => {
  it('returns INTERNAL_ERROR without internal details and logs them', async () => {
    const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const app = new Hono();
    app.use('*', requestContext());
    app.get('/boom', () => {
      throw new Error('database password is hunter2');
    });
    app.onError(handleUnexpectedError);

    const response = await app.request('http://localhost/boom');
    const body = await response.text();

    expect(response.status).toBe(500);
    expect(JSON.parse(body)).toMatchObject({ code: 'INTERNAL_ERROR', status: 500 });
    expect(body).not.toContain('hunter2');
    expect(response.headers.get('X-Request-Id')).toBeTruthy();
    expect(errorLog).toHaveBeenCalledWith(expect.stringContaining('request.failed'));
  });
});
