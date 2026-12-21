// Durable Object «Настройки»: один объект на весь чат (ADR-0006, FR-35, FR-38).
// Хранит версию, время, значения, промпты и журнал 20 изменений. Методы вызываются по RPC
// и возвращают результат данными, как у объекта разговора (ADR-0005).
// С этапа 5 параметры памяти — в токенах; настройки этапа 4 переводятся при первом чтении (FR-54),
// длины промптов считаются токенизатором (FR-51, ADR-0007). С этапа 6 — подгрузка recallTokens (FR-65):
// у сохранённых раньше настроек — значение по умолчанию; не переданное при сохранении — прежнее.
// С этапа 8 — порог раннего сжатия compressAtPercent (FR-82) так же; правило FR-84 — только при сохранении.
// С этапа 7 — порог driftWarningPercent (FR-81) так же и образцы точности подсчёта токенов
// отдельным ключом (FR-76, ADR-0009): не входят в версию настроек и журнал изменений.
// С этапа 9 — бюджет фактов pinnedFactsTokens (FR-102) и промпт extract (FR-103) так же.
// С этапа 10 — лимит поисков historySearches (FR-122) так же.

import { DurableObject } from 'cloudflare:workers';
import { logEvent } from '../../../../../platform/logger.js';
import { openTokenizer } from '../../../../../platform/tokenizer/open-tokenizer.js';
import {
  PROMPT_NAMES,
  appendChange,
  checkCompressionRoom,
  convertStage4Values,
  diffSettings,
  isStage4Values,
  validateSettings,
  withOptionalPrompts,
  withOptionalValues,
} from '../domain/settings-rules.js';
import { appendSample } from '../domain/token-accuracy.js';
import { DEFAULT_SETTINGS } from './settings-defaults.js';
import { joinPrompts } from '../../web-chat/application/agent-loop.js';
import { TOOL_PROMPTS } from '../../web-chat/adapters/tool-prompts.js';

const STATE_KEY = 'state';
const CHANGES_KEY = 'changes';
const ACCURACY_KEY = 'tokenAccuracy';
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
    stored = {
      ...stored,
      values: withOptionalValues(stored.values, DEFAULT_SETTINGS.values),
      prompts: withOptionalPrompts(stored.prompts, DEFAULT_SETTINGS.prompts),
    };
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

  // RPC: образец точности подсчёта токенов { rough, tokenizer, actual } (FR-76, FR-77).
  // Чтение, добавление и запись без ожидания других операций между ними: объект обрабатывает
  // вызовы по очереди, одновременные ответы не затирают образцы друг друга (FM-040).
  async recordTokenSample(sample) {
    const stored = (await this.ctx.storage.get(ACCURACY_KEY)) ?? { samples: [], updatedAt: null };
    const updatedAt = new Date().toISOString();
    await this.ctx.storage.put(ACCURACY_KEY, {
      samples: appendSample(stored.samples, sample),
      updatedAt,
    });
  }

  // RPC: образцы и действующий порог для админки (FR-79).
  async getTokenAccuracy() {
    const stored = (await this.ctx.storage.get(ACCURACY_KEY)) ?? { samples: [], updatedAt: null };
    const { values } = await this.#current(openTokenizer());
    return { ...stored, driftWarningPercent: values.driftWarningPercent };
  }

  // RPC: сохранить. { status: 'ok', state, fields } | { status: 'invalid', field, detail } | { status: 'conflict' }.
  // Проверка версии, запись настроек и журнала — одна транзакция (FR-35, FM-014, TM-022).
  // Бюджет проверяется и по оценке, если словарь не открылся: оценка сверху строже (FR-50, FR-53).
  async save({ version, values: sent, prompts: sentPrompts }) {
    const tokenizer = openTokenizer();
    // Параметры после этапа 5 и промпт extract необязательны в запросе (контракт 3.1.0–3.4.0):
    // если поля нет — сохраняется прежнее значение.
    const current = await this.#current(tokenizer);
    const values = withOptionalValues(sent, current.values);
    const prompts = withOptionalPrompts(sentPrompts, current.prompts);
    const checked = validateSettings({ values, prompts }, tokenizer.count);
    if (!checked.ok) return { status: 'invalid', field: checked.field, detail: checked.detail };
    // Окно после фолда под порогом раннего сжатия — только при сохранении (FR-84, FM-047).
    // С поиском описание инструмента — часть системного промпта ответа (FR-110, ADR-0012).
    const { system } = checked.settings.prompts;
    const room = checkCompressionRoom(
      checked.settings.values,
      tokenizer.count(
        checked.settings.values.historySearches > 0
          ? joinPrompts(system, TOOL_PROMPTS.toolPrompt)
          : system,
      ),
    );
    if (room) return { status: 'invalid', field: room.field, detail: room.detail };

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
