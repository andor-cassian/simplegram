// Приёмочные тесты ограничения частоты чтения настроек. Спецификация: docs/specs/admin.md, FR-126.
// Изменять только по явному запросу инженера (DEV-03). Тесты добавлены с разрешения инженера 2026-12-23.

import { env } from 'cloudflare:workers';
import { reset } from 'cloudflare:test';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { signedInApp as app, waitForWholeWindow } from '../support/session.js';
import { API, expectProblem, nextIp, post, scriptedAi } from './support/api.js';
import { ADMIN_SETTINGS, saveSettings } from './support/admin.js';

const READS_PER_MINUTE = 60;
const PUBLIC_SETTINGS = `${API}/settings`;
const READ_URLS = [PUBLIC_SETTINGS, ADMIN_SETTINGS, `${API}/admin/token-accuracy`];

const read = (url, ip, bindings = env) =>
  app.request(url, { headers: { 'CF-Connecting-IP': ip } }, bindings);

// Чтения по кругу по всем трём адресам: счётчик у них общий.
async function exhaustReads(ip) {
  await waitForWholeWindow();
  const statuses = [];
  for (let count = 0; count < READS_PER_MINUTE; count += 1) {
    statuses.push((await read(READ_URLS[count % READ_URLS.length], ip)).status);
  }
  return statuses;
}

afterEach(async () => {
  vi.restoreAllMocks();
  await reset();
});

describe('FR-126. Чтение настроек ограничено по частоте', { timeout: 30_000 }, () => {
  it('AC-141 после 60 чтений за минуту все три адреса отвечают 429, другой IP читает', async () => {
    const ip = nextIp();
    expect(new Set(await exhaustReads(ip))).toEqual(new Set([200]));

    const settings = { idFromName: vi.fn(), get: vi.fn(), getByName: vi.fn() };
    for (const url of READ_URLS) {
      const response = await read(url, ip, { ...env, SETTINGS: settings });
      await expectProblem(response, 429, 'RATE_LIMITED');
      expect(Number(response.headers.get('Retry-After'))).toBeGreaterThan(0);
    }
    for (const call of Object.values(settings)) expect(call).not.toHaveBeenCalled();
    expect((await read(PUBLIC_SETTINGS, nextIp())).status).toBe(200);
  });

  it('AC-141 счётчик не работает — 503, настройки не читаются', async () => {
    const limiter = { limit: vi.fn().mockRejectedValue(new Error('limiter down')) };
    for (const url of READ_URLS) {
      const response = await read(url, nextIp(), { ...env, SETTINGS_READ_RATE_LIMITER: limiter });
      await expectProblem(response, 503, 'SETTINGS_UNAVAILABLE');
    }
  });

  it('AC-142 исчерпанные чтения не мешают сохранить настройки и отправить сообщение', async () => {
    const ip = nextIp();
    await exhaustReads(ip);
    expect((await read(PUBLIC_SETTINGS, ip)).status).toBe(429);

    const saved = await saveSettings({ values: { windowMaxTokens: 3000 } }, { ip });
    expect(saved.status).toBe(200);
    const sent = await post(scriptedAi(), 'Hello', ip);
    expect(sent.status).toBe(200);
  });
});
