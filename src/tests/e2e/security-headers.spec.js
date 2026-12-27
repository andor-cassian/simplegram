// Заголовки безопасности страниц (TM-002, TM-021). Источник: src/workers/simplegram/public/_headers.

import { test, expect } from '@playwright/test';

for (const path of ['/', '/admin']) {
  test(`${path} запрещает встроенные и сторонние скрипты через CSP`, async ({ request }) => {
    const response = await request.get(path);
    const csp = response.headers()['content-security-policy'];

    expect(response.status()).toBe(200);
    expect(csp).toContain("script-src 'self'");
    expect(csp).not.toContain('unsafe-inline');
    expect(csp).toContain("frame-ancestors 'none'");
    expect(response.headers()['x-content-type-options']).toBe('nosniff');
  });
}

test('админка закрыта от поисковиков (FR-29)', async ({ request }) => {
  const response = await request.get('/admin');

  expect(response.headers()['x-robots-tag']).toBe('noindex, nofollow');
});

test('чат и админка не остаются в кэше браузера после выхода (FR-182)', async ({ request }) => {
  for (const path of ['/', '/admin']) {
    expect((await request.get(path)).headers()['cache-control']).toBe('no-store');
  }
});
