// Интеграционные тесты настроек: журнал сохранений (TM-019), запасные значения при сбое и при
// сохранённых значениях вне границ (FR-41, TM-023, FM-016). Workers AI подменяется (TEST-05).

import { env } from 'cloudflare:workers';
import { reset, runInDurableObject } from 'cloudflare:test';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { signedInApp as app } from '../../../../../tests/support/session.js';
import { DEFAULT_SETTINGS } from './settings-defaults.js';
import { settingsStub } from './settings-store.js';

const IP = '198.51.100.7';
const ai = () => ({
  run: vi.fn(async () => ({
    response: { reply: 'ok' },
    usage: { prompt_tokens: 1, completion_tokens: 1 },
  })),
});

const sendMessage = (testEnv) =>
  app.request(
    'http://localhost/api/v1/messages',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': IP },
      body: JSON.stringify({ text: 'Hello' }),
    },
    testEnv,
  );

async function save(prompts) {
  const state = await (await app.request('http://localhost/api/v1/admin/settings', {}, env)).json();
  return app.request(
    'http://localhost/api/v1/admin/settings',
    {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': IP },
      body: JSON.stringify({
        version: state.version,
        values: state.values,
        prompts: { ...state.prompts, ...prompts },
      }),
    },
    env,
  );
}

const events = (spy) => spy.mock.calls.map(([line]) => JSON.parse(line));

afterEach(async () => {
  vi.restoreAllMocks();
  await reset();
});

describe('Settings', () => {
  it('logs every save as settings.updated without prompt text and IP (TM-019)', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const secretPrompt = 'Top secret prompt wording.';

    expect((await save({ system: secretPrompt })).status).toBe(200);

    const updated = events(log).find(({ event }) => event === 'settings.updated');
    expect(updated).toMatchObject({ version: 1, fields: ['prompts.system'] });
    expect(updated.prompts['prompts.system']).toMatchObject({
      length: secretPrompt.length,
      sha256: expect.stringMatching(/^[0-9a-f]{64}$/),
    });
    const output = log.mock.calls.join('\n');
    expect(output).not.toContain(secretPrompt);
    expect(output).not.toContain(IP);
  });

  it('chat answers with defaults when settings storage fails (FR-41, TM-023)', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const broken = {
      idFromName: () => {
        throw new Error('storage down');
      },
    };
    const model = ai();

    const response = await sendMessage({ ...env, AI: model, SETTINGS: broken });

    expect(response.status).toBe(200);
    // С поиском к системному промпту добавлено описание инструмента (ADR-0012, п. 3).
    expect(
      model.run.mock.calls[0][1].messages[0].content.startsWith(DEFAULT_SETTINGS.prompts.system),
    ).toBe(true);
    expect(events(errors).map(({ event }) => event)).toContain('settings.fallback');
  });

  it('a save that fails after writing leaves neither values nor change log (FM-014)', async () => {
    const result = await runInDurableObject(settingsStub(env.SETTINGS), async (settings, state) => {
      const transaction = state.storage.transaction.bind(state.storage);
      // Сбой после записи внутри транзакции: запись должна откатиться целиком.
      vi.spyOn(state.storage, 'transaction').mockImplementation((callback) =>
        transaction(async (txn) => {
          await callback(txn);
          throw new Error('crash after put');
        }),
      );
      const saving = settings.save({
        version: 0,
        ...DEFAULT_SETTINGS,
        values: { ...DEFAULT_SETTINGS.values, windowMaxTokens: 3000 },
      });
      await expect(saving).rejects.toThrow('crash after put');
      vi.restoreAllMocks();
      return settings.getState();
    });

    expect(result).toMatchObject({ version: 0, changes: [] });
    expect(result.values.windowMaxTokens).toBe(DEFAULT_SETTINGS.values.windowMaxTokens);
  });

  it('stored values outside the current bounds fall back to defaults (FM-016)', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'log').mockImplementation(() => {});
    await runInDurableObject(settingsStub(env.SETTINGS), (_, state) =>
      state.storage.put('state', {
        version: 3,
        updatedAt: '2026-12-10T10:00:00Z',
        values: { ...DEFAULT_SETTINGS.values, windowMaxTokens: 50 },
        prompts: { ...DEFAULT_SETTINGS.prompts, system: 'Stale prompt.' },
      }),
    );
    const model = ai();

    expect((await sendMessage({ ...env, AI: model })).status).toBe(200);

    expect(
      model.run.mock.calls[0][1].messages[0].content.startsWith(DEFAULT_SETTINGS.prompts.system),
    ).toBe(true);
    expect(events(errors)).toContainEqual(
      expect.objectContaining({ event: 'settings.fallback', reason: 'invalid', version: 3 }),
    );
  });
});

describe('Settings: recall (stage 6, FR-65)', () => {
  const put = (body) =>
    app.request(
      'http://localhost/api/v1/admin/settings',
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': IP },
        body: JSON.stringify(body),
      },
      env,
    );
  const read = async () =>
    (await app.request('http://localhost/api/v1/admin/settings', {}, env)).json();

  it('gives settings saved before stage 6 the default recall', async () => {
    const { recallTokens, ...stage5Values } = DEFAULT_SETTINGS.values;
    await runInDurableObject(settingsStub(env.SETTINGS), (_, state) =>
      state.storage.put('state', {
        version: 3,
        updatedAt: '2026-12-14T10:00:00.000Z',
        values: { ...stage5Values, windowMaxTokens: 3000 },
        prompts: DEFAULT_SETTINGS.prompts,
      }),
    );

    const state = await read();

    expect(state.version).toBe(3);
    expect(state.values).toMatchObject({ windowMaxTokens: 3000, recallTokens });
  });

  it('keeps the saved recall when a save does not send it', async () => {
    const first = await read();
    expect(
      (
        await put({
          version: first.version,
          values: { ...first.values, recallTokens: 200 },
          prompts: first.prompts,
        })
      ).status,
    ).toBe(200);

    const second = await read();
    const { recallTokens, ...withoutRecall } = second.values;
    expect(recallTokens).toBe(200);
    const saved = await put({
      version: second.version,
      values: { ...withoutRecall, windowMaxTokens: 3000 },
      prompts: second.prompts,
    });

    expect(saved.status).toBe(200);
    expect((await read()).values).toMatchObject({ windowMaxTokens: 3000, recallTokens: 200 });
  });
});

describe('Settings: token accuracy (stage 7, FR-76, FR-81, ADR-0009)', () => {
  const read = async () =>
    (await app.request('http://localhost/api/v1/admin/settings', {}, env)).json();

  it('keeps the drift threshold when a save does not send it', async () => {
    const first = await read();
    expect(first.values.driftWarningPercent).toBe(3);
    const { driftWarningPercent, ...withoutThreshold } = first.values;
    expect(driftWarningPercent).toBe(3);

    const saved = await app.request(
      'http://localhost/api/v1/admin/settings',
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': IP },
        body: JSON.stringify({
          version: first.version,
          values: { ...withoutThreshold, windowMaxTokens: 3000 },
          prompts: first.prompts,
        }),
      },
      env,
    );

    expect(saved.status).toBe(200);
    expect((await read()).values).toMatchObject({ windowMaxTokens: 3000, driftWarningPercent: 3 });
  });

  it('stores samples apart from the settings version and change log', async () => {
    const stub = settingsStub(env.SETTINGS);
    await Promise.all([
      stub.recordTokenSample({ rough: 900, tokenizer: 300, actual: 300 }),
      stub.recordTokenSample({ rough: 1200, tokenizer: 400, actual: 400 }),
    ]);

    const stored = await stub.getTokenAccuracy();
    const state = await read();

    expect(stored.samples).toHaveLength(2);
    expect(stored.driftWarningPercent).toBe(3);
    expect(stored.updatedAt).not.toBeNull();
    expect(state.version).toBe(0);
    expect(state.changes).toEqual([]);
  });
});
