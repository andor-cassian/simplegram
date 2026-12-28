// Правила настроек чата (docs/specs/admin.md, docs/specs/tokens.md, ADR-0006, ADR-0007): границы,
// согласование значений, журнал. Чистые функции: одна и та же проверка при сохранении и при каждом
// чтении (FR-30…FR-32, FM-016). Параметры памяти — в токенах (FR-44); с этапа 6 — подгрузка (FR-65);
// с этапа 7 — порог предупреждения о расхождении подсчёта токенов (FR-81); с этапа 8 — порог раннего
// сжатия (FR-82) и правило «окно после фолда под порогом», только при сохранении (FR-84); с этапа 9 —
// бюджет блока закреплённых фактов (FR-102) и промпт извлечения фактов (FR-103).

export const SETTINGS_BOUNDS = Object.freeze({
  promptBudgetTokens: { min: 2000, max: 12000, step: 1 },
  windowMaxTokens: { min: 500, max: 8000, step: 1 },
  // Верхняя граница зависит от окна: не больше «окно − 100» (FR-50).
  windowAfterFoldTokens: { min: 0, max: 7900, step: 1 },
  summaryLengthTokens: { min: 150, max: 1000, step: 1 },
  maxMessageTokens: { min: 100, max: 600, step: 1 },
  replyMaxTokens: { min: 100, max: 800, step: 1 },
  replyTemperature: { min: 0, max: 1, step: 0.1 },
  summaryTemperature: { min: 0, max: 1, step: 0.1 },
  retentionDays: { min: 1, max: 7, step: 1 },
  recallTokens: { min: 0, max: 1000, step: 1 },
  driftWarningPercent: { min: 1, max: 20, step: 1 },
  compressAtPercent: { min: 50, max: 70, step: 1 },
  pinnedFactsTokens: { min: 0, max: 1000, step: 1 },
  historySearches: { min: 0, max: 9, step: 1 },
  documentTokens: { min: 0, max: 3000, step: 1 },
});

export const PROMPT_NAMES = Object.freeze(['system', 'summarize', 'compact', 'extract']);
export const PROMPT_MAX_LENGTH = 3000;
// Запас бюджета на служебную разметку промпта: накладные шаблона и JSON сводки (FR-50).
export const BUDGET_RESERVE_TOKENS = 100;
// Наименьшая разница между окном и окном после фолда (FR-50).
export const FOLD_GAP_TOKENS = 100;
export const CHANGES_KEPT = 20;

const LABELS = Object.freeze({
  promptBudgetTokens: 'Prompt budget',
  windowMaxTokens: 'Window',
  windowAfterFoldTokens: 'Window after fold',
  summaryLengthTokens: 'Summary length',
  maxMessageTokens: 'Message length',
  replyMaxTokens: 'Reply max_tokens',
  replyTemperature: 'Reply temperature',
  summaryTemperature: 'Summary temperature',
  retentionDays: 'Retention',
  recallTokens: 'History search',
  driftWarningPercent: 'Token drift warning',
  compressAtPercent: 'Compress at',
  pinnedFactsTokens: 'Pinned facts',
  historySearches: 'History searches per message',
  documentTokens: 'Document tokens',
});

const invalid = (field, detail) => ({ ok: false, field, detail });

// Шаг 0,1 проверяется по десятым долям: 0.3 в двоичной записи не кратно 0.1 точно.
function isOnStep(value, step) {
  if (step >= 1) return Number.isInteger(value);
  const tenths = value * 10;
  return Math.abs(tenths - Math.round(tenths)) < 1e-9;
}

function checkValue(name, value) {
  const { min, max, step } = SETTINGS_BOUNDS[name];
  const inRange = typeof value === 'number' && value >= min && value <= max;
  if (inRange && isOnStep(value, step)) return null;
  const stepText = step < 1 ? ` in steps of ${step}` : '';
  return invalid(`values.${name}`, `${LABELS[name]} must be from ${min} to ${max}${stepText}.`);
}

function checkPrompt(name, text) {
  if (typeof text === 'string' && text.length >= 1 && text.length <= PROMPT_MAX_LENGTH) return null;
  return invalid(`prompts.${name}`, `Prompt must contain 1 to ${PROMPT_MAX_LENGTH} characters.`);
}

// Наименьший бюджет (FR-50, FM-007): системный промпт, сводка наибольшей длины, полное окно
// сообщение наибольшей длины и результаты search_history (FR-65, FR-110), в токенах.
export function minimumPromptBudget(values, systemTokens) {
  return (
    systemTokens +
    values.summaryLengthTokens +
    values.windowMaxTokens +
    values.maxMessageTokens +
    (values.recallTokens ?? 0) +
    BUDGET_RESERVE_TOKENS
  );
}

// Наибольший промпт сразу после фолда (FR-84): то же, что minimumPromptBudget, но с окном после фолда
// и с блоком закреплённых фактов по его бюджету (FR-94). В бюджет FR-50 блок не входит: промпт больше
// бюджета сжимается компактингом.
export const promptAfterFold = (values, systemTokens) =>
  minimumPromptBudget({ ...values, windowMaxTokens: values.windowAfterFoldTokens }, systemTokens) +
  (values.pinnedFactsTokens ?? 0);

// Правило FR-84 — только при сохранении: после фолда промпт должен быть не больше порога раннего
// сжатия, иначе фолд шёл бы на каждом сообщении (FM-044). При чтении не проверяется, чтобы
// настройки, сохранённые до этапа 8, не сбрасывались к значениям по умолчанию (FM-047).
export function checkCompressionRoom(values, systemTokens) {
  const threshold = Math.floor((values.promptBudgetTokens * values.compressAtPercent) / 100);
  const excess = promptAfterFold(values, systemTokens) - threshold;
  if (excess <= 0) return null;
  const fits = Math.max(values.windowAfterFoldTokens - excess, 0);
  return invalid(
    'values.windowAfterFoldTokens',
    `Window after fold must be at most ${fits} tokens: with the system prompt, summary, recall, pinned facts and message it must stay under the compression threshold (${values.compressAtPercent} % of the budget, ${threshold} tokens).`,
  );
}

// countTokens — подсчёт токенов системного промпта; null — бюджет не проверяется (словарь не
// открылся, а оценка сверху не должна сбрасывать сохранённые настройки, FR-53).
function checkConsistency(values, prompts, countTokens) {
  if (values.windowAfterFoldTokens > values.windowMaxTokens - FOLD_GAP_TOKENS) {
    return invalid(
      'values.windowAfterFoldTokens',
      `Window after fold must be at least ${FOLD_GAP_TOKENS} tokens smaller than the window.`,
    );
  }
  if (!countTokens) return null;
  const minimum = minimumPromptBudget(values, countTokens(prompts.system));
  if (values.promptBudgetTokens < minimum) {
    return invalid(
      'values.promptBudgetTokens',
      `Prompt budget must be at least ${minimum} tokens: system prompt, summary, window, message and recall must fit.`,
    );
  }
  return null;
}

// { values, prompts } → { ok: true, settings } с обрезанными промптами | { ok: false, field, detail }.
// Форму и лишние поля уже проверила схема контракта; здесь — границы, шаг и согласование.
export function validateSettings({ values, prompts }, countTokens = null) {
  const trimmed = Object.fromEntries(
    PROMPT_NAMES.map((name) => [name, String(prompts[name] ?? '').trim()]),
  );
  for (const name of Object.keys(SETTINGS_BOUNDS)) {
    const problem = checkValue(name, values[name]);
    if (problem) return problem;
  }
  for (const name of PROMPT_NAMES) {
    const problem = checkPrompt(name, trimmed[name]);
    if (problem) return problem;
  }
  const problem = checkConsistency(values, trimmed, countTokens);
  if (problem) return problem;
  const known = Object.fromEntries(
    Object.keys(SETTINGS_BOUNDS).map((name) => [name, values[name]]),
  );
  return { ok: true, settings: { values: known, prompts: trimmed } };
}

// Поля, изменённые сохранением, для журнала (FR-38): «было → стало».
export function diffSettings(before, after) {
  const values = Object.keys(SETTINGS_BOUNDS)
    .filter((name) => before.values[name] !== after.values[name])
    .map((name) => ({
      field: `values.${name}`,
      from: before.values[name],
      to: after.values[name],
    }));
  const prompts = PROMPT_NAMES.filter((name) => before.prompts[name] !== after.prompts[name]).map(
    (name) => ({ field: `prompts.${name}`, from: before.prompts[name], to: after.prompts[name] }),
  );
  return [...values, ...prompts];
}

// Новая запись журнала первой, не больше CHANGES_KEPT записей.
export function appendChange(changes, change) {
  return [change, ...changes].slice(0, CHANGES_KEPT);
}

// Параметры, добавленные после этапа 5: необязательны в запросе сохранения (контракт 3.1.0–3.5.0),
// у сохранённых раньше настроек — значение по умолчанию (FR-65, FR-81, FR-82, FR-102, FR-122, FR-259).
export const OPTIONAL_VALUES = Object.freeze([
  'recallTokens',
  'driftWarningPercent',
  'compressAtPercent',
  'pinnedFactsTokens',
  'historySearches',
  'documentTokens',
]);

// Недостающие необязательные параметры берутся из fallback: значений по умолчанию при чтении,
// действующих настроек при сохранении.
export function withOptionalValues(values, fallback) {
  const missing = OPTIONAL_VALUES.filter((name) => values[name] === undefined);
  return missing.length === 0
    ? values
    : { ...values, ...Object.fromEntries(missing.map((name) => [name, fallback[name]])) };
}

// Промпты, добавленные после этапа 5: необязательны в запросе сохранения, у сохранённых раньше
// настроек — значение по умолчанию (FR-103). Пустая строка не подменяется: её отклонит проверка.
export const OPTIONAL_PROMPTS = Object.freeze(['extract']);

export function withOptionalPrompts(prompts, fallback) {
  const missing = OPTIONAL_PROMPTS.filter((name) => prompts?.[name] === undefined);
  return missing.length === 0
    ? prompts
    : { ...prompts, ...Object.fromEntries(missing.map((name) => [name, fallback[name]])) };
}

// Значения этапа 4 (в символах и парах) узнаются по полю окна в парах (FR-54).
export const isStage4Values = (values) =>
  values !== null && typeof values === 'object' && 'windowMaxPairs' in values;

// Перевод настроек этапа 4 в токены (FR-54): параметры модели и срок хранения переносятся как есть,
// параметры памяти и длина сообщения — значения по умолчанию. Промпты не меняются.
const CARRIED_OVER = Object.freeze([
  'replyMaxTokens',
  'replyTemperature',
  'summaryTemperature',
  'retentionDays',
]);

export function convertStage4Values(values, defaults) {
  const carried = Object.fromEntries(
    CARRIED_OVER.filter((name) => name in values).map((name) => [name, values[name]]),
  );
  return { ...defaults, ...carried };
}
