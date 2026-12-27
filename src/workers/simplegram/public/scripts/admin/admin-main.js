// Страница админки (docs/specs/admin.md): загрузка, сохранение, сброс, журнал, оценка стоимости.

import { adminEn as texts } from '../../i18n/admin-en.js';
import { loadUser } from '../account-api.js';
import { setupSignOut, showUser } from '../account-header.js';
import { applyTexts } from '../chat-view.js';
import { setupLetteringToggle } from '../lettering.js';
import { setupThemeToggle } from '../theme.js';
import { loadAdminSettings, saveAdminSettings } from './admin-api.js';
import {
  buildForm,
  clearFieldErrors,
  fillForm,
  fillValues,
  readForm,
  setPrompt,
  showFieldError,
  showPromptTokens,
} from './admin-form.js';
import { renderBudget, renderChanges, renderCost, renderReadOnly } from './admin-view.js';
import { budgetBreakdown, foldEveryMessages } from './budget-breakdown.js';
import { renderChanged } from './changed-fields.js';
import { estimateCost } from './cost-estimate.js';
import { ModelSettings } from './model-settings.js';
import { setupTokenAccuracy } from './token-accuracy.js';

const byId = (id) => document.getElementById(id);
const elements = {
  form: byId('settings-form'),
  loading: byId('loading'),
  loadError: byId('load-error'),
  loadErrorText: byId('load-error-text'),
  saveButton: byId('save'),
  statusText: byId('save-status-text'),
  reload: byId('reload'),
  cost: byId('cost-estimate'),
  breakdown: byId('budget-breakdown'),
  frequency: byId('summary-frequency'),
  readOnly: byId('read-only'),
  readOnlyList: byId('read-only-list'),
  changes: byId('changes'),
  changeList: byId('change-list'),
  changesEmpty: byId('changes-empty'),
  accuracy: byId('token-accuracy'),
};
const models = new ModelSettings(
  elements.form,
  {
    group: byId('group-reply-model'),
    select: byId('reply-model'),
    active: byId('active-model'),
    unsaved: byId('active-model-unsaved'),
    others: byId('other-models-unsaved'),
  },
  texts,
);
const loadAccuracy = setupTokenAccuracy(elements.accuracy, texts);

// Последнее состояние с сервера: версия для сохранения и значения по умолчанию для сброса.
let state = null;
let isSaving = false;

const SAVE_TEXT_BY_REASON = {
  conflict: 'conflict',
  signedOut: 'signedOut',
  rateLimited: 'rateLimited',
  invalid: 'invalid',
  failed: 'saveFailed',
};

function setStatus(text, { showReload = false } = {}) {
  elements.statusText.textContent = text;
  elements.reload.hidden = !showReload;
}

function updateCost() {
  if (!state) return;
  const { values } = readForm(elements.form);
  const isComplete = Object.values(values).every(Number.isFinite);
  // Длины промптов в токенах — последние посчитанные сервером (FR-51).
  if (!isComplete) return;
  const model = models.shownModel();
  const system = model?.systemTokens ?? state.promptTokens.system;
  const promptTokens = { ...state.promptTokens, system };
  showPromptTokens(elements.form, 'system', promptTokens, texts);
  renderCost(elements.cost, estimateCost(values, promptTokens, model), texts);
  // Распределение бюджета и частота сводки по значениям формы (FR-85, FR-86).
  renderBudget(
    elements,
    { budget: budgetBreakdown(values, system), foldEvery: foldEveryMessages(values, system) },
    texts,
  );
}

// Есть ли правки, которых нет на сервере (FM-022).
const hasUnsavedChanges = () => Boolean(state) && models.changes(state).count > 0;

// После любой правки: подсветка (FR-168) и оценки по значениям формы.
function refresh() {
  if (!state) return;
  const changes = models.changes(state);
  renderChanged(elements.form, changes, texts);
  // «Saved.» рядом с новой правкой читалось бы как «всё сохранено».
  if (changes.count > 0 && elements.statusText.textContent === texts.saved) setStatus('');
  updateCost();
}

function showState(next) {
  state = next;
  fillForm(elements.form, state, texts);
  models.load(state);
  renderReadOnly(elements.readOnlyList, state.readOnly, texts);
  renderChanges({ list: elements.changeList, empty: elements.changesEmpty }, state.changes, {
    texts,
    nameOf: (id) => models.nameOf(id),
  });
  refresh();
  clearFieldErrors(elements.form);
}

function showLoaded(isLoaded) {
  elements.loading.hidden = true;
  elements.loadError.hidden = isLoaded;
  // Текст ошибки есть только пока ошибка показана: скрытый текст читал бы экранный диктор при поиске.
  elements.loadErrorText.textContent = isLoaded ? '' : texts.loadFailed;
  elements.form.hidden = !isLoaded;
  elements.readOnly.hidden = !isLoaded;
  elements.changes.hidden = !isLoaded;
  elements.accuracy.hidden = !isLoaded;
}

// Загрузка при открытии, по Retry и по Reload после конфликта (AC-38, AC-42, AC-48).
async function load() {
  elements.loading.hidden = false;
  elements.loadError.hidden = true;
  const result = await loadAdminSettings();
  if (result.isDenied) {
    window.location.replace('/');
    return;
  }
  if (result.ok) showState(result.state);
  showLoaded(result.ok);
  setStatus('');
  // Блок точности подсчёта грузится своим запросом: его сбой не мешает форме (AC-93). Пока
  // настройки не загрузились, блок скрыт, и на странице одна кнопка Retry.
  if (result.ok) loadAccuracy();
}

function setSaving(saving) {
  isSaving = saving;
  elements.saveButton.disabled = saving;
  elements.saveButton.textContent = saving ? texts.saving : texts.save;
}

function showSaveFailure(result) {
  const isInvalid = result.reason === 'invalid';
  if (isInvalid && showFieldError(elements.form, models.reveal(result.field), result.detail)) {
    refresh();
    setStatus(texts.invalid);
    return;
  }
  const text =
    result.reason === 'invalid' && result.detail
      ? result.detail
      : texts[SAVE_TEXT_BY_REASON[result.reason]];
  setStatus(text, { showReload: result.reason === 'conflict' });
}

// Сохранение одним запросом (FR-35). При ошибке правки остаются в форме (AC-49).
async function save() {
  if (isSaving || !state) return;
  clearFieldErrors(elements.form);
  setSaving(true);
  const result = await saveAdminSettings({ version: state.version, ...models.read() });
  setSaving(false);
  if (!result.ok) {
    showSaveFailure(result);
    return;
  }
  showState(result.state);
  setStatus(texts.saved);
}

function resetPrompt(name) {
  if (!state) return;
  if (name === 'system' && models.shownModel()) models.resetSystem();
  else setPrompt(elements.form, name, state.defaults.prompts[name]);
  refresh();
}

function restoreDefaults() {
  if (!state) return;
  fillValues(elements.form, state.defaults.values);
  Object.keys(state.defaults.prompts).forEach((name) =>
    setPrompt(elements.form, name, state.defaults.prompts[name]),
  );
  if (models.shownModel()) models.restoreDefaults();
  refresh();
}

applyTexts(document, texts);
setupThemeToggle(byId('theme-toggle'), texts);
setupLetteringToggle(byId('lettering-toggle'), texts);
setupSignOut();
buildForm(elements.form, texts, { onReset: resetPrompt });
setSaving(false);

elements.form.addEventListener('submit', (event) => {
  event.preventDefault();
  save();
});
elements.form.addEventListener('input', refresh);
byId('reply-model').addEventListener('change', (event) => {
  clearFieldErrors(elements.form);
  models.select(event.target.value);
  refresh();
});
byId('active-model').addEventListener('change', (event) => {
  models.use(event.target.value);
  refresh();
});
byId('restore-defaults').addEventListener('click', restoreDefaults);
byId('load-retry').addEventListener('click', load);
elements.reload.addEventListener('click', load);
// Перед уходом со страницы с несохранёнными правками браузер спрашивает подтверждение (FM-022).
window.addEventListener('beforeunload', (event) => {
  if (hasUnsavedChanges()) event.preventDefault();
});

// Шапка: сбой её загрузки не мешает настройкам.
async function loadAccount() {
  const result = await loadUser();
  if (result.status === 'ok') showUser(result.user);
}

loadAccount();
load();
