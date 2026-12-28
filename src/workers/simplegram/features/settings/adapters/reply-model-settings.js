// Настройки моделей ответа для объекта настроек, чата и админки (FR-145…FR-163, ADR-0015).

import { logEvent } from '../../../../../platform/logger.js';
import {
  DEFAULT_MODEL,
  REPLY_MODELS,
  findModel,
} from '../../web-chat/adapters/models/all-models/model-list.js';
import { withToolPrompt } from '../../web-chat/adapters/tool-prompts.js';
import { ownSettings, validateModelSettings } from '../domain/model-settings-rules.js';
import { DEFAULT_SETTINGS } from './settings-defaults.js';

// Модели, у которых свой набор настроек; у модели по умолчанию он в общих values и prompts.
const OTHER_MODELS = REPLY_MODELS.filter(({ id }) => id !== DEFAULT_MODEL.id);
const byModel = (build) =>
  Object.fromEntries(OTHER_MODELS.map((model) => [model.id, build(model)]));

const defaultsOf = (model) => {
  const { values } = ownSettings(DEFAULT_SETTINGS);
  const { maxTokens, temperature } = model.replyCall;
  return {
    values: { ...values, replyMaxTokens: maxTokens, replyTemperature: temperature },
    prompts: { system: model.systemPrompt },
  };
};

export const defaultModels = () => ({
  activeModel: DEFAULT_MODEL.id,
  models: byModel(defaultsOf),
});

// Сохранённые настройки моделей. Настройки до выбора модели их не содержат: включена модель по
// умолчанию, остальные получают копию её настроек (FR-161). Непрошедший проверку набор тоже
// заменяется копией, которая всегда согласована с общими: сбой одной модели не трогает другую.
export function storedModels(stored, shared, count) {
  const models = byModel((model) => {
    const own = stored.models?.[model.id];
    if (!own) return ownSettings(shared);
    const checked = validateModelSettings(model, shared, own, { count });
    if (checked.ok) return checked.settings;
    logEvent('error', 'settings.model_fallback', { model: model.id, field: checked.field });
    return ownSettings(shared);
  });
  return { activeModel: findModel(stored.activeModel)?.id ?? DEFAULT_MODEL.id, models };
}

// Проверка при сохранении. Не переданное в запросе остаётся прежним.
// → { ok: true, settings: { activeModel, models } } | { ok: false, field, detail }.
export function checkModels(sent, current, shared, count) {
  const activeModel = sent.activeModel ?? current.activeModel;
  const models = {};
  for (const model of OTHER_MODELS) {
    const own = sent.models?.[model.id] ?? current.models[model.id];
    const countPrompt = (system, historySearches) =>
      count(historySearches > 0 ? withToolPrompt(system, model) : system);
    const checked = validateModelSettings(model, shared, own, { count, countPrompt });
    if (!checked.ok) return checked;
    models[model.id] = checked.settings;
  }
  return { ok: true, settings: { activeModel, models } };
}

// Для чата: включённая модель и то, чем её настройки отличаются от общих (FR-159).
export function toReplyModels({ activeModel, models }) {
  const own = Object.fromEntries(
    Object.entries(models).map(([id, { values, prompts }]) => [
      id,
      {
        policy: {
          promptBudgetTokens: values.promptBudgetTokens,
          historySearches: values.historySearches,
          replyMaxTokens: values.replyMaxTokens + (findModel(id)?.reasoningTokens ?? 0),
        },
        system: prompts.system,
      },
    ]),
  );
  return { active: activeModel, own };
}

// Параметры вызова ответа моделей со своими настройками; тайм-аут — из файла модели.
export const toReplyCalls = ({ models }) =>
  Object.fromEntries(
    Object.entries(models).map(([id, { values }]) => [
      id,
      {
        ...findModel(id).replyCall,
        maxTokens: values.replyMaxTokens,
        temperature: values.replyTemperature,
      },
    ]),
  );

// Список моделей для админки: названия, цены, длина действующего промпта и значения для сброса.
export function modelCatalog({ prompts, models }, count) {
  return REPLY_MODELS.map((model) => ({
    id: model.id,
    name: model.name,
    inputNeuronsPerMillion: model.neurons.input,
    outputNeuronsPerMillion: model.neurons.output,
    reasoningTokens: model.reasoningTokens,
    systemTokens: count((models[model.id]?.prompts ?? prompts).system),
    defaults: defaultsOf(model),
  }));
}
