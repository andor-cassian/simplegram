// Правила настроек чата (docs/specs/admin.md, ADR-0006): границы, согласование значений, журнал.
// Чистые функции: одна и та же проверка при сохранении и при каждом чтении (FR-30…FR-32, FM-016).

export const SETTINGS_BOUNDS = Object.freeze({
  windowMaxPairs: { min: 2, max: 20, step: 1 },
  foldPairs: { min: 1, max: 19, step: 1 },
  promptBudgetChars: { min: 4000, max: 24000, step: 1 },
  summaryMaxChars: { min: 500, max: 2000, step: 1 },
  maxMessageLength: { min: 200, max: 2000, step: 1 },
  replyMaxTokens: { min: 100, max: 800, step: 1 },
  replyTemperature: { min: 0, max: 1, step: 0.1 },
  summaryMaxTokens: { min: 200, max: 1000, step: 1 },
  summaryTemperature: { min: 0, max: 1, step: 0.1 },
  retentionDays: { min: 1, max: 7, step: 1 },
});

export const PROMPT_NAMES = Object.freeze(['system', 'summarize', 'compact']);
export const PROMPT_MAX_LENGTH = 3000;
// Запас бюджета на служебную разметку промпта: JSON сводки и ответа (FR-31).
export const BUDGET_RESERVE_CHARS = 200;
export const CHANGES_KEPT = 20;

const LABELS = Object.freeze({
  windowMaxPairs: 'Window',
  foldPairs: 'Fold portion',
  promptBudgetChars: 'Prompt budget',
  summaryMaxChars: 'Summary length',
  maxMessageLength: 'Message length',
  replyMaxTokens: 'Reply max_tokens',
  replyTemperature: 'Reply temperature',
  summaryMaxTokens: 'Summary max_tokens',
  summaryTemperature: 'Summary temperature',
  retentionDays: 'Retention',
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

// Наименьший бюджет, при котором компактинг укладывает промпт: системный промпт, сводка
// наибольшей длины и сообщение наибольшей длины (FR-31, FM-007).
export function minimumPromptBudget(values, systemPrompt) {
  return (
    systemPrompt.length + values.summaryMaxChars + values.maxMessageLength + BUDGET_RESERVE_CHARS
  );
}

function checkConsistency(values, prompts) {
  if (values.foldPairs >= values.windowMaxPairs) {
    return invalid('values.foldPairs', 'Fold portion must be smaller than the window.');
  }
  const minimum = minimumPromptBudget(values, prompts.system);
  if (values.promptBudgetChars < minimum) {
    return invalid(
      'values.promptBudgetChars',
      `Prompt budget must be at least ${minimum} characters: system prompt, summary and message must fit.`,
    );
  }
  return null;
}

// { values, prompts } → { ok: true, settings } с обрезанными промптами | { ok: false, field, detail }.
// Форму и лишние поля уже проверила схема контракта; здесь — границы, шаг и согласование.
export function validateSettings({ values, prompts }) {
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
  const problem = checkConsistency(values, trimmed);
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
