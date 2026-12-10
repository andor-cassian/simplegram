// Durable Object «Настройки»: один объект на весь чат (ADR-0006, FR-35, FR-38).
// Хранит версию, время, значения, промпты и журнал 20 изменений. Методы вызываются по RPC
// и возвращают результат данными, как у объекта разговора (ADR-0005).

import { DurableObject } from 'cloudflare:workers';
import { appendChange, diffSettings, validateSettings } from '../domain/settings-rules.js';
import { DEFAULT_SETTINGS } from './settings-defaults.js';

const STATE_KEY = 'state';
const CHANGES_KEY = 'changes';

const defaultState = () => ({
  version: 0,
  updatedAt: null,
  values: DEFAULT_SETTINGS.values,
  prompts: DEFAULT_SETTINGS.prompts,
});

export class Settings extends DurableObject {
  // Сохранённые настройки, проверенные теми же правилами, что при сохранении. Не прошедшие
  // проверку (например, после выпуска, сузившего границы) заменяются значениями по умолчанию (FM-016).
  async #current(storage = this.ctx.storage) {
    const stored = await storage.get(STATE_KEY);
    if (!stored) return { ...defaultState(), fallback: false };
    const checked = validateSettings(stored);
    if (checked.ok) return { ...stored, ...checked.settings, fallback: false };
    return {
      ...defaultState(),
      version: stored.version,
      updatedAt: stored.updatedAt,
      fallback: true,
    };
  }

  // RPC: настройки для сообщения чата.
  async getEffective() {
    const { version, values, prompts, fallback } = await this.#current();
    return { version, values, prompts, fallback };
  }

  // RPC: всё для админки — настройки и журнал.
  async getState() {
    const current = await this.#current();
    const changes = (await this.ctx.storage.get(CHANGES_KEY)) ?? [];
    return { ...current, changes };
  }

  // RPC: сохранить. { status: 'ok', state, fields } | { status: 'invalid', field, detail } | { status: 'conflict' }.
  // Проверка версии, запись настроек и журнала — одна транзакция (FR-35, FM-014, TM-022).
  async save({ version, values, prompts }) {
    const checked = validateSettings({ values, prompts });
    if (!checked.ok) return { status: 'invalid', field: checked.field, detail: checked.detail };

    return this.ctx.storage.transaction(async (txn) => {
      const before = await this.#current(txn);
      if (version !== before.version) return { status: 'conflict' };
      const next = {
        version: before.version + 1,
        updatedAt: new Date().toISOString(),
        ...checked.settings,
      };
      const fields = diffSettings(before, next);
      const changes = appendChange((await txn.get(CHANGES_KEY)) ?? [], {
        version: next.version,
        changedAt: next.updatedAt,
        fields,
      });
      await txn.put({ [STATE_KEY]: next, [CHANGES_KEY]: changes });
      return { status: 'ok', state: { ...next, changes }, fields };
    });
  }
}
