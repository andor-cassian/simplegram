// Свои настройки моделей ответа (docs/specs/reply-model.md, FR-159…FR-162, ADR-0015). Чистые функции.
//
// Настройки модели по умолчанию лежат в общих { values, prompts }, как до выбора модели. У остальных
// моделей — свой набор { values, prompts: { system } } для полей ниже; всё прочее общее. Проверяется
// набор модели поверх общих значений, теми же правилами, что и общие настройки.

import { checkCompressionRoom, validateSettings } from './settings-rules.js';

export const MODEL_VALUE_NAMES = Object.freeze([
  'promptBudgetTokens',
  'replyMaxTokens',
  'replyTemperature',
  'historySearches',
]);

const pickValues = (values) =>
  Object.fromEntries(MODEL_VALUE_NAMES.map((name) => [name, values[name]]));

// Свои поля из полного набора настроек: копия для новой модели (FR-161).
export const ownSettings = ({ values, prompts }) => ({
  values: pickValues(values),
  prompts: { system: prompts.system },
});

// Полный набор настроек, с которым работает модель: общие и поверх них свои.
export const settingsOfModel = (shared, own) => ({
  values: { ...shared.values, ...own.values },
  prompts: { ...shared.prompts, ...own.prompts },
});

// Ошибка общего поля при проверке модели значит, что её бюджет не вмещает общие параметры: общие
// уже проверены сами по себе.
function modelField(id, field) {
  const [kind, name] = field.split('.');
  const isOwn = kind === 'prompts' ? name === 'system' : MODEL_VALUE_NAMES.includes(name);
  return `models.${id}.${isOwn ? field : 'values.promptBudgetTokens'}`;
}

// model: { id, name }. countPrompt(system, historySearches) — размер системного промпта вместе с
// описанием инструмента для правила раннего сжатия (FR-84); без него правило не проверяется, как
// при чтении. → { ok: true, settings } | { ok: false, field, detail }.
export function validateModelSettings({ id, name }, shared, own, { count, countPrompt } = {}) {
  const fail = ({ field, detail }) => ({
    ok: false,
    field: modelField(id, field),
    detail: `${name}: ${detail}`,
  });
  const checked = validateSettings(settingsOfModel(shared, own), count ?? null);
  if (!checked.ok) return fail(checked);
  const { values, prompts } = checked.settings;
  const room = countPrompt
    ? checkCompressionRoom(values, countPrompt(prompts.system, values.historySearches))
    : null;
  return room ? fail(room) : { ok: true, settings: ownSettings(checked.settings) };
}

// Поля, изменённые сохранением, для журнала (FR-145): activeModel и models.<имя>.<поле>.
export function diffModelSettings(before, after) {
  const active =
    before.activeModel === after.activeModel
      ? []
      : [{ field: 'activeModel', from: before.activeModel, to: after.activeModel }];
  const own = Object.keys(after.models).flatMap((id) => {
    const [from, to] = [before.models[id], after.models[id]];
    const values = MODEL_VALUE_NAMES.filter((name) => from.values[name] !== to.values[name]).map(
      (name) => ({
        field: `models.${id}.values.${name}`,
        from: from.values[name],
        to: to.values[name],
      }),
    );
    return from.prompts.system === to.prompts.system
      ? values
      : [
          ...values,
          {
            field: `models.${id}.prompts.system`,
            from: from.prompts.system,
            to: to.prompts.system,
          },
        ];
  });
  return [...active, ...own];
}
