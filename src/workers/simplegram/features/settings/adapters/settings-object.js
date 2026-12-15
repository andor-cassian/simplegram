// Durable Object «Настройки»: один объект на весь чат (ADR-0006, FR-35, FR-38).
// Хранит версию, время, значения, промпты и журнал 20 изменений. Методы вызываются по RPC
// и возвращают результат данными, как у объекта разговора (ADR-0005).
// С этапа 5 параметры памяти — в токенах; настройки этапа 4 переводятся при первом чтении (FR-54),
// длины промптов считаются токенизатором (FR-51, ADR-0007). С этапа 6 — подгрузка recallTokens (FR-65):
// у сохранённых раньше настроек — значение по умолчанию; не переданное при сохранении — прежнее.

import { DurableObject } from 'cloudflare:workers';
import { logEvent } from '../../../../../platform/logger.js';
import { openTokenizer } from '../../../../../platform/tokenizer/open-tokenizer.js';
import {
  PROMPT_NAMES,
  appendChange,
  convertStage4Values,
  diffSettings,
  isStage4Values,
  validateSettings,
  withRecallDefault,
} from '../domain/settings-rules.js';
import { DEFAULT_SETTINGS } from './settings-defaults.js';

const STATE_KEY = 'state';
const CHANGES_KEY = 'changes';
const CHANGE_KIND = Object.freeze({ saved: 'saved', converted: 'convertedToTokens' });

const defaultState = () => ({
  version: 0,
  updatedAt: null,
  values: DEFAULT_SETTINGS.values,
  prompts: DEFAULT_SETTINGS.prompts,
});

// Записи журнала до этапа 5 были только сохранениями в админке.
const withKind = (changes) => changes.map((change) => ({ kind: CHANGE_KIND.saved, ...change }));

export class Settings extends DurableObject {
  // Перевод настроек этапа 4 в токены одной транзакцией с записью в журнал (FR-54).
  async #convertStage4(stored, storage) {
    const next = {
      version: stored.version + 1,
      updatedAt: new Date().toISOString(),
      values: convertStage4Values(stored.values, DEFAULT_SETTINGS.values),
      prompts: stored.prompts,
    };
    const changes = appendChange((await storage.get(CHANGES_KEY)) ?? [], {
      version: next.version,
      changedAt: next.updatedAt,
      kind: CHANGE_KIND.converted,
      fields: [],
    });
    await storage.put({ [STATE_KEY]: next, [CHANGES_KEY]: changes });
    logEvent('info', 'settings.converted', { version: next.version });
    return next;
  }

  // Сохранённые настройки, проверенные теми же правилами, что при сохранении. Не прошедшие
  // проверку (например, после выпуска, сузившего границы) заменяются значениями по умолчанию (FM-016).
  async #current(tokenizer, storage = this.ctx.storage) {
    let stored = await storage.get(STATE_KEY);
    if (!stored) return { ...defaultState(), fallback: false };
    if (isStage4Values(stored.values)) stored = await this.#convertStage4(stored, storage);
    stored = { ...stored, values: withRecallDefault(stored.values, DEFAULT_SETTINGS.values) };
    const checked = validateSettings(stored, tokenizer.exact ? tokenizer.count : null);
    if (checked.ok) return { ...stored, ...checked.settings, fallback: false };
    return {
      ...defaultState(),
      version: stored.version,
      updatedAt: stored.updatedAt,
      fallback: true,
    };
  }

  // Длины действующих промптов для админки (FR-51); без словаря — оценка (FR-53).
  #promptTokens(prompts, tokenizer) {
    const counts = Object.fromEntries(
      PROMPT_NAMES.map((name) => [name, tokenizer.count(prompts[name])]),
    );
    return { exact: tokenizer.exact, ...counts };
  }

  // RPC: настройки для сообщения чата.
  async getEffective() {
    const { version, values, prompts, fallback } = await this.#current(openTokenizer());
    return { version, values, prompts, fallback };
  }

  // RPC: всё для админки — настройки, длины промптов в токенах и журнал.
  async getState() {
    const tokenizer = openTokenizer();
    const current = await this.#current(tokenizer);
    const changes = withKind((await this.ctx.storage.get(CHANGES_KEY)) ?? []);
    return { ...current, promptTokens: this.#promptTokens(current.prompts, tokenizer), changes };
  }

  // RPC: сохранить. { status: 'ok', state, fields } | { status: 'invalid', field, detail } | { status: 'conflict' }.
  // Проверка версии, запись настроек и журнала — одна транзакция (FR-35, FM-014, TM-022).
  // Бюджет проверяется и по оценке, если словарь не открылся: оценка сверху строже (FR-50, FR-53).
  async save({ version, values: sent, prompts }) {
    const tokenizer = openTokenizer();
    // recallTokens необязателен в запросе (контракт 3.1.0): если его нет — сохраняется прежнее значение.
    const values =
      sent.recallTokens === undefined
        ? { ...sent, recallTokens: (await this.#current(tokenizer)).values.recallTokens }
        : sent;
    const checked = validateSettings({ values, prompts }, tokenizer.count);
    if (!checked.ok) return { status: 'invalid', field: checked.field, detail: checked.detail };

    return this.ctx.storage.transaction(async (txn) => {
      const before = await this.#current(tokenizer, txn);
      if (version !== before.version) return { status: 'conflict' };
      const next = {
        version: before.version + 1,
        updatedAt: new Date().toISOString(),
        ...checked.settings,
      };
      const fields = diffSettings(before, next);
      const changes = appendChange(withKind((await txn.get(CHANGES_KEY)) ?? []), {
        version: next.version,
        changedAt: next.updatedAt,
        kind: CHANGE_KIND.saved,
        fields,
      });
      await txn.put({ [STATE_KEY]: next, [CHANGES_KEY]: changes });
      const promptTokens = this.#promptTokens(next.prompts, tokenizer);
      return { status: 'ok', state: { ...next, promptTokens, changes }, fields };
    });
  }
}
