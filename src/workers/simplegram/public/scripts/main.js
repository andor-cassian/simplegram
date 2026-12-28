// Связывает состояние, отрисовку, учётную запись и клиент API.

import { en as texts } from '../i18n/en.js';
import { loadUser } from './account-api.js';
import { setupSignOut, showUser } from './account-header.js';
import {
  closeConversation,
  loadConversations,
  loadHistory,
  loadPublicSettings,
  postMessage,
} from './api-client.js';
import { DEFAULT_LIMITS, isSendable } from './chat-state.js';
import { ChatTabs } from './chat-tabs.js';
import { ChatTabsView } from './chat-tabs-view.js';
import { applyTexts, renderComposer, renderFeed } from './chat-view.js';
import { saveDraft, takeDraft } from './draft.js';
import { setupLetteringToggle } from './lettering.js';
import { setupThemeToggle } from './theme.js';

const elements = {
  feed: document.getElementById('feed'),
  list: document.getElementById('feed-list'),
  empty: document.getElementById('feed-empty'),
  form: document.getElementById('composer'),
  input: document.getElementById('message-input'),
  sendButton: document.getElementById('send-button'),
  counter: document.getElementById('message-counter'),
  hint: document.getElementById('message-hint'),
  themeToggle: document.getElementById('theme-toggle'),
  aiNotice: document.getElementById('ai-notice'),
  privacyNote: document.getElementById('privacy-note'),
  closeDialog: document.getElementById('close-chat-dialog'),
  closeText: document.getElementById('close-chat-text'),
  status: document.getElementById('account-status'),
};

// Действующие лимит длины и срок хранения; до ответа сервера — значения по умолчанию (FR-40).
let limits = DEFAULT_LIMITS;
let isUserLoaded = false;
// Вкладка, о закрытии которой спрашивает окно.
let closingTab = null;

// Вкладки и чаты: идентификаторы даёт сервер, в браузере они не хранятся (FR-184, FR-271).
const tabs = new ChatTabs(render);
const tabsView = new ChatTabsView({
  bar: document.getElementById('chat-tabs'),
  list: document.getElementById('chat-tabs-list'),
  texts,
  tabs,
  actions: { select: selectTab, close: askToClose, add: addTab },
});
let renderedView = null;

function render() {
  tabsView.render();
  const tab = tabs.selected;
  // Лента перерисовывается, только если изменилась она: ответ в другой вкладке не сбивает прокрутку.
  if (renderedView === tab.view) return;
  renderedView = tab.view;
  const actions = { onRetry: (id) => deliver(tab, id), onRetryHistory: () => openTab(tab) };
  renderFeed({ ...elements, view: tab.view, texts, ...actions });
}

const updateComposer = () => renderComposer({ ...elements, texts, max: limits.maxMessageLength });

function renderLimits() {
  elements.aiNotice.textContent = texts.aiNotice(limits.retentionDays);
  elements.privacyNote.textContent = texts.privacyNote(limits.retentionDays);
  elements.closeText.textContent = texts.closeChatText(limits.retentionDays);
  updateComposer();
}

// Если настройки недоступны, остаются значения по умолчанию, ошибка не показывается (AC-51).
async function applyPublicSettings() {
  const settings = await loadPublicSettings();
  if (!settings) return;
  limits = settings;
  renderLimits();
}

// Кто вошёл и какие чаты открыты. Без сессии «/» — страница входа.
async function ensureUser() {
  if (isUserLoaded) return true;
  const [result, chats] = await Promise.all([loadUser(), loadConversations()]);
  if (result.status === 'signedOut') window.location.replace('/');
  if (result.status !== 'ok' || !chats) return false;
  isUserLoaded = true;
  showUser(result.user);
  tabs.start(chats, result.user.conversationId);
  tabsView.show();
  tabsView.reveal();
  return true;
}

function failureText({ detail, resetAt }) {
  if (!resetAt) return detail;
  const time = new Date(resetAt).toLocaleTimeString('en', { hour: '2-digit', minute: '2-digit' });
  return texts.errorDailyLimit(time);
}

// Вход уведёт со страницы: неотправленное из всех вкладок вернётся в поле ввода после него (AC-202).
const saveUnsent = () =>
  saveDraft(tabs.all.flatMap(({ state }) => state.textsFailedBy('signedOut')).join('\n'));

// Названия вкладок и модель нового чата. Сбой не мешает: останутся прежние.
async function refreshTabs(options) {
  const chats = await loadConversations();
  if (chats) tabs.update(chats, options);
}

function showFailure(tab, id, result) {
  // Разговор истёк: Retry отправит сообщение в новый разговор (FR-24, AC-28).
  if (result.reason === 'expired') tabs.detach(tab);
  tab.state.markFailed(id, result.reason, failureText(result));
  if (result.reason === 'signedOut') saveUnsent();
  // Чаты открыли на другом устройстве: здесь их не видно, а закрыть нужно один из них (AC-287).
  if (result.reason === 'chatLimit') refreshTabs({ withMissing: true });
}

function showReply(tab, id, result) {
  const isNew = tab.conversationId === null;
  tab.conversationId = result.conversationId;
  tab.state.markSent(id, result.reply, result.model);
  if (!isNew) return;
  // Вкладку закрыли до первого ответа: идентификатор чата известен только теперь.
  if (tab.isClosed) closeConversation(result.conversationId);
  else refreshTabs();
}

// Отправка в очереди своей вкладки (FR-25, FR-273). Сообщение закрытой вкладки не уходит.
async function send(tab, id) {
  if (tab.isClosed) return;
  // Пока не известен последний разговор, сообщение начало бы лишний новый.
  if (!(await ensureUser())) {
    tab.state.markFailed(id, 'server');
    return;
  }
  const { state, conversationId } = tab;
  const message = { text: state.getText(id), conversationId, idempotencyKey: state.getKey(id) };
  const result = await postMessage(message);
  if (tab !== tabs.selected) tab.hasNews = true;
  if (result.isSent) showReply(tab, id, result);
  else showFailure(tab, id, result);
}

function deliver(tab, id) {
  tabs.nameByMessage(tab, tab.state.getText(id));
  tab.state.markSending(id);
  tab.queue.enqueue(() => send(tab, id));
}

function submitMessage() {
  const text = elements.input.value;
  if (!isSendable(text, limits.maxMessageLength)) return;
  elements.input.value = '';
  updateComposer();
  elements.input.focus();
  deliver(tabs.selected, tabs.selected.state.addMessage(text));
}

async function restoreConversation(tab) {
  if (tab.conversationId === null) {
    tab.state.setStatus('ready');
    return;
  }
  const result = await loadHistory(tab.conversationId);
  if (result.status === 'ok') {
    tab.isLoaded = true;
    tab.state.restore(result.messages, result.truncated, result.model);
  } else if (result.status === 'notFound') {
    tabs.detach(tab);
    tab.state.setStatus('expired');
  } else {
    tab.state.setStatus('loadFailed');
  }
}

// Открытие страницы или вкладки и Retry после неудачной загрузки (FR-22, FR-184, AC-30). Пользователь
// загружается в очереди отправки: сообщение, отправленное раньше времени, его дождётся.
async function openTab(tab) {
  tab.state.setStatus('loading');
  if (await tab.queue.enqueue(ensureUser)) await restoreConversation(tab);
  else tab.state.setStatus('loadFailed');
}

// Показать то, что относится к выбранной вкладке: набранный текст и переписку.
function showSelected() {
  const tab = tabs.selected;
  elements.input.value = tab.draft;
  updateComposer();
  tabsView.reveal();
  if (!tab.isLoaded && tab.view.status !== 'loading') openTab(tab);
}

const keepDraft = () => {
  tabs.selected.draft = elements.input.value;
};

function selectTab(tab) {
  if (tab === tabs.selected) return;
  keepDraft();
  tabs.select(tab);
  showSelected();
}

// Новая вкладка (FR-270, FR-272). Модель могли сменить в админке, пока страница открыта.
function addTab() {
  keepDraft();
  tabs.add();
  showSelected();
  elements.input.focus();
  refreshTabs();
}

async function closeTab(tab) {
  elements.status.textContent = '';
  const isDone = tab.conversationId === null || (await closeConversation(tab.conversationId));
  if (tab.isClosed) return;
  if (!isDone) {
    elements.status.textContent = texts.errorCloseChat;
    return;
  }
  const wasSelected = tab === tabs.selected;
  tabs.remove(tab);
  if (wasSelected) showSelected();
  tabsView.focusSelected();
}

// Пустая вкладка закрывается без вопроса (FR-275).
function askToClose(tab) {
  if (tabs.isEmpty(tab)) {
    closeTab(tab);
    return;
  }
  closingTab = tab;
  // Esc и Cancel закрывают окно без изменений: returnValue остаётся пустым или 'cancel'.
  elements.closeDialog.returnValue = '';
  elements.closeDialog.showModal();
}
elements.closeDialog.addEventListener('close', () => {
  if (elements.closeDialog.returnValue === 'close') closeTab(closingTab);
});

applyTexts(document, texts);
setupThemeToggle(elements.themeToggle, texts);
setupLetteringToggle(document.getElementById('lettering-toggle'), texts);
setupSignOut();
// Набранное до загрузки скрипта не стирается.
elements.input.value = takeDraft() || elements.input.value;
renderLimits();
applyPublicSettings();
openTab(tabs.selected);

elements.input.addEventListener('input', updateComposer);
elements.input.addEventListener('keydown', (event) => {
  if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return;
  event.preventDefault();
  submitMessage();
});
elements.form.addEventListener('submit', (event) => {
  event.preventDefault();
  submitMessage();
});
elements.input.focus();
