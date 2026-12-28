// Форма админки: поля параметров и промптов, заполнение, чтение, ошибки у полей (FR-29…FR-32).
// С этапа 5 параметры памяти — в токенах, под промптом — его длина в токенах (FR-44, FR-51).
// Тексты промптов выводятся только как значение поля ввода, без разбора HTML (TM-021).
// С этапа 6 — подгрузка из долговременной памяти (FR-65). Поле, которого сервер не прислал
// (сервер старше этапа 6), скрывается и не отправляется (контракт 3.1.0: recallTokens необязателен).
// С этапа 7 так же — порог предупреждения о расхождении токенов (FR-81, контракт 3.2.0), с этапа 8 —
// порог раннего сжатия (FR-82, контракт 3.3.0), с этапа 9 — бюджет закреплённых фактов (FR-102) и
// четвёртый промпт «Extract facts» (FR-103, контракт 3.4.0), с этапа 10 — лимит поисков
// search_history (FR-122, контракт 3.5.0), со спринта 12 — documentTokens (FR-259, контракт 4.5.0). Промпт, которого сервер не прислал, скрывается.

import { createFieldHelp } from './field-help.js';

export const FIELD_GROUPS = Object.freeze({
  memory: [
    'promptBudgetTokens',
    'windowMaxTokens',
    'windowAfterFoldTokens',
    'summaryLengthTokens',
    'recallTokens',
    'historySearches',
    'documentTokens',
    'pinnedFactsTokens',
    'driftWarningPercent',
    'compressAtPercent',
  ],
  limits: ['maxMessageTokens', 'retentionDays'],
  model: ['replyMaxTokens', 'replyTemperature', 'summaryTemperature'],
});
export const PROMPT_NAMES = Object.freeze(['system', 'summarize', 'compact', 'extract']);
const VALUE_NAMES = Object.values(FIELD_GROUPS).flat();
const PROMPT_MAX_LENGTH = 3000;

function createElement(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

function createError(id) {
  const error = createElement('p', 'field__error');
  error.id = id;
  error.hidden = true;
  return error;
}

// Место для слова «Changed» (FR-168); field — имя поля, как в changedNames.
function createChangedMark(name, field, inputId) {
  const mark = createElement('span', 'field__changed');
  mark.id = `${name}-changed`;
  Object.assign(mark.dataset, { field, input: inputId });
  return mark;
}

function createValueField(name, texts) {
  const wrapper = createElement('div', 'field');
  const label = createElement('label', 'field__label', texts.fields[name]);
  const input = createElement('input', 'field__input');
  input.type = 'number';
  input.id = `field-${name}`;
  input.name = name;
  input.inputMode = name.endsWith('Temperature') ? 'decimal' : 'numeric';
  input.setAttribute('aria-describedby', `${name}-changed ${name}-range ${name}-error`);
  label.htmlFor = input.id;
  const range = createElement('span', 'field__range');
  range.id = `${name}-range`;
  const head = createElement('div', 'field__head');
  const help = createFieldHelp(name, {
    label: texts.helpLabel(texts.fields[name]),
    text: texts.fieldHelp[name],
  });
  head.append(label, help, createChangedMark(name, `values.${name}`, input.id));
  wrapper.append(head, input, range, createError(`${name}-error`));
  return wrapper;
}

function createPromptField(name, texts, onReset) {
  const group = createElement('fieldset', 'admin__group admin__prompt');
  const textarea = createElement('textarea', 'field__textarea');
  textarea.id = `prompt-${name}`;
  textarea.name = name;
  textarea.rows = 8;
  textarea.maxLength = PROMPT_MAX_LENGTH;
  const describedBy = ['changed', 'hint', 'tokens', 'error'].map((part) => `${name}-${part}`);
  textarea.setAttribute('aria-describedby', describedBy.join(' '));
  const label = createElement('label', 'visually-hidden', texts.prompts[name]);
  label.htmlFor = textarea.id;
  const hint = createElement('p', 'field__range', texts.promptHints[name]);
  hint.id = `${name}-hint`;
  // Длина сохранённого промпта в токенах; считает сервер, поэтому обновляется после сохранения.
  const tokens = createElement('p', 'field__range');
  tokens.id = `${name}-tokens`;
  const reset = createElement('button', 'admin__button', texts.resetToDefault);
  reset.type = 'button';
  reset.addEventListener('click', () => onReset(name));
  const legend = createElement('legend', '', texts.prompts[name]);
  const mark = createChangedMark(name, `prompts.${name}`, textarea.id);
  // Название группы не меняется от правки; диктор читает отметку в описании поля.
  mark.setAttribute('aria-hidden', 'true');
  legend.append(mark);
  group.append(legend, label, textarea, hint, tokens);
  group.append(createError(`${name}-error`), reset);
  return group;
}

// Строит поля один раз при загрузке страницы.
export function buildForm(root, texts, { onReset }) {
  for (const [group, names] of Object.entries(FIELD_GROUPS)) {
    const fieldset = root.querySelector(`#group-${group}`);
    names.forEach((name) => fieldset.append(createValueField(name, texts)));
  }
  const prompts = root.querySelector('#prompt-fields');
  PROMPT_NAMES.forEach((name) => prompts.append(createPromptField(name, texts, onReset)));
}

const valueInput = (root, name) => root.querySelector(`#field-${name}`);
const promptInput = (root, name) => root.querySelector(`#prompt-${name}`);

export function fillForm(root, { values, prompts, bounds, promptTokens }, texts) {
  for (const name of VALUE_NAMES) {
    const input = valueInput(root, name);
    const known = name in bounds && values[name] !== undefined;
    input.closest('.field').hidden = !known;
    input.disabled = !known;
    if (!known) continue;
    const { min, max, step } = bounds[name];
    Object.assign(input, { min, max, step, value: String(values[name]) });
    const note = texts.fieldNotes[name];
    root.querySelector(`#${name}-range`).textContent = note
      ? `${texts.range(min, max)}, ${note}`
      : texts.range(min, max);
  }
  PROMPT_NAMES.forEach((name) => {
    const known = prompts[name] !== undefined;
    const input = promptInput(root, name);
    input.closest('.admin__prompt').hidden = !known;
    input.disabled = !known;
    if (!known) return;
    setPrompt(root, name, prompts[name]);
    showPromptTokens(root, name, promptTokens, texts);
  });
}

export function showPromptTokens(root, name, promptTokens, texts) {
  root.querySelector(`#${name}-tokens`).textContent = texts.promptTokens(
    promptTokens[name],
    promptTokens.exact,
  );
}

export function setPrompt(root, name, text) {
  promptInput(root, name).value = text;
}

export function fillValues(root, values) {
  VALUE_NAMES.forEach((name) => {
    if (values[name] !== undefined) valueInput(root, name).value = String(values[name]);
  });
}

// Пустое поле даёт null: сервер отклонит его с названием поля (FR-30).
const toNumber = (text) => (text.trim() === '' ? null : Number(text));

export function readForm(root) {
  return {
    values: Object.fromEntries(
      VALUE_NAMES.filter((name) => !valueInput(root, name).disabled).map((name) => [
        name,
        toNumber(valueInput(root, name).value),
      ]),
    ),
    prompts: Object.fromEntries(
      PROMPT_NAMES.filter((name) => !promptInput(root, name).disabled).map((name) => [
        name,
        promptInput(root, name).value,
      ]),
    ),
  };
}

// field из ответа API: values.windowMaxTokens или prompts.system. Возвращает true, если поле найдено.
export function showFieldError(root, field, detail) {
  const [kind, name] = (field ?? '').split('.');
  const input = kind === 'prompts' ? promptInput(root, name) : valueInput(root, name);
  const error = root.querySelector(`#${name}-error`);
  if (!input || !error) return false;
  input.setAttribute('aria-invalid', 'true');
  error.textContent = detail ?? '';
  error.hidden = false;
  input.focus();
  return true;
}

export function clearFieldErrors(root) {
  root.querySelectorAll('[aria-invalid="true"]').forEach((input) => {
    input.removeAttribute('aria-invalid');
  });
  root.querySelectorAll('.field__error').forEach((error) => {
    error.textContent = '';
    error.hidden = true;
  });
}
