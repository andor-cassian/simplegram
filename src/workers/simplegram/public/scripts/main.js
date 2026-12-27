// Связывает состояние, отрисовку, учётную запись и клиент API.

import { en as texts } from '../i18n/en.js';
import { loadUser } from './account-api.js';
import { setupSignOut, showUser } from './account-header.js';
import { loadHistory, loadPublicSettings, postMessage } from './api-client.js';
import { DEFAULT_LIMITS, createChatState, isSendable } from './chat-state.js';
import { applyTexts, renderComposer, renderFeed, renderNewChat } from './chat-view.js';
import { saveDraft, takeDraft } from './draft.js';
import { createSendQueue } from './send-queue.js';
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
  newChat: document.getElementById('new-chat'),
  aiNotice: document.getElementById('ai-notice'),
  privacyNote: document.getElementById('privacy-note'),
  newChatDialog: document.getElementById('new-chat-dialog'),
  newChatText: document.getElementById('new-chat-text'),
};

// Действующие лимит длины и срок хранения; до ответа сервера — значения по умолчанию (FR-40).
let limits = DEFAULT_LIMITS;
// Открытый разговор: идентификатор даёт сервер, в браузере он не хранится (FR-184).
let conversationId = null;
let isUserLoaded = false;

const queue = createSendQueue();

function render(view) {
  renderFeed({ ...elements, view, texts, onRetry: deliver, onRetryHistory: openChat });
  renderNewChat(elements.newChat, {
    hasConversation: conversationId !== null || view.messages.length > 0,
    isBusy: view.status === 'loading',
  });
}

const state = createChatState(render);

const updateComposer = () => renderComposer({ ...elements, texts, max: limits.maxMessageLength });

function renderLimits() {
  elements.aiNotice.textContent = texts.aiNotice(limits.retentionDays);
  elements.privacyNote.textContent = texts.privacyNote(limits.retentionDays);
  elements.newChatText.textContent = texts.newChatText(limits.retentionDays);
  updateComposer();
}

// Если настройки недоступны, остаются значения по умолчанию, ошибка не показывается (AC-51).
async function applyPublicSettings() {
  const settings = await loadPublicSettings();
  if (!settings) return;
  limits = settings;
  renderLimits();
}

// Кто вошёл и какой разговор открыть. Без сессии «/» — страница входа.
async function ensureUser() {
  if (isUserLoaded) return true;
  const result = await loadUser();
  if (result.status === 'signedOut') window.location.replace('/');
  if (result.status !== 'ok') return false;
  isUserLoaded = true;
  conversationId = result.user.conversationId;
  showUser(result.user);
  return true;
}

function failureText({ detail, resetAt }) {
  if (!resetAt) return detail;
  const time = new Date(resetAt).toLocaleTimeString('en', { hour: '2-digit', minute: '2-digit' });
  return texts.errorDailyLimit(time);
}

function showFailure(id, result) {
  // Разговор истёк: Retry отправит сообщение в новый разговор (FR-24, AC-28).
  if (result.reason === 'expired') conversationId = null;
  state.markFailed(id, result.reason, failureText(result));
  // Вход уведёт со страницы: текст вернётся в поле ввода после него (AC-202).
  if (result.reason === 'signedOut') saveDraft(state.textsFailedBy('signedOut').join('\n'));
}

// Отправка в очереди (FR-25). Если до отправки или во время неё начали новый чат, сообщения
// в ленте уже нет: оно не уходит, а пришедший ответ остаётся в прежнем разговоре.
async function send(id) {
  if (!state.has(id)) return;
  // Пока не известен последний разговор, сообщение начало бы лишний новый.
  if (!(await ensureUser())) {
    state.markFailed(id, 'server');
    return;
  }
  const result = await postMessage({
    text: state.getText(id),
    conversationId,
    idempotencyKey: state.getKey(id),
  });
  if (!state.has(id)) return;
  if (!result.isSent) {
    showFailure(id, result);
    return;
  }
  conversationId = result.conversationId;
  state.markSent(id, result.reply, result.model);
}

function deliver(id) {
  state.markSending(id);
  queue.enqueue(() => send(id));
}

function submitMessage() {
  const text = elements.input.value;
  if (!isSendable(text, limits.maxMessageLength)) return;
  elements.input.value = '';
  updateComposer();
  elements.input.focus();
  deliver(state.addMessage(text));
}

async function restoreConversation() {
  if (conversationId === null) {
    state.setStatus('ready');
    return;
  }
  const result = await loadHistory(conversationId);
  if (result.status === 'ok') {
    state.restore(result.messages, result.truncated, result.model);
  } else if (result.status === 'notFound') {
    conversationId = null;
    state.setStatus('expired');
  } else {
    state.setStatus('loadFailed');
  }
}

// Открытие страницы и Retry после неудачной загрузки (FR-22, FR-184, AC-30). Пользователь
// загружается в очереди отправки: сообщение, отправленное раньше времени, его дождётся.
async function openChat() {
  state.setStatus('loading');
  if (await queue.enqueue(ensureUser)) await restoreConversation();
  else state.setStatus('loadFailed');
}

// Новый чат (FR-185): прежний остаётся на сервере до конца срока хранения.
function startNewChat() {
  conversationId = null;
  state.reset();
  elements.input.focus();
}

// Esc и Cancel закрывают окно без изменений: returnValue остаётся пустым или 'cancel'.
elements.newChat.addEventListener('click', () => {
  elements.newChatDialog.returnValue = '';
  elements.newChatDialog.showModal();
});
elements.newChatDialog.addEventListener('close', () => {
  if (elements.newChatDialog.returnValue === 'start') startNewChat();
});

applyTexts(document, texts);
setupThemeToggle(elements.themeToggle, texts);
setupLetteringToggle(document.getElementById('lettering-toggle'), texts);
setupSignOut();
// Набранное до загрузки скрипта не стирается.
elements.input.value = takeDraft() || elements.input.value;
renderLimits();
applyPublicSettings();
openChat();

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
