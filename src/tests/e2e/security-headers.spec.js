// Заголовки безопасности страницы (TM-002). Источник: src/workers/simplegram/public/_headers.

import { test, expect } from '@playwright/test';

test('страница запрещает встроенные и сторонние скрипты через CSP', async ({ request }) => {
  const response = await request.get('/');
  const csp = response.headers()['content-security-policy'];

  expect(response.status()).toBe(200);
  expect(csp).toContain("script-src 'self'");
  expect(csp).not.toContain('unsafe-inline');
  expect(csp).toContain("frame-ancestors 'none'");
  expect(response.headers()['x-content-type-options']).toBe('nosniff');
});
