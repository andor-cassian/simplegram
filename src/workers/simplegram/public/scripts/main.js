// Связывает состояние, отрисовку, хранилище разговора и клиент API.

import { en as texts } from '../i18n/en.js';
import { deleteConversation, loadHistory, loadPublicSettings, postMessage } from './api-client.js';
import { DEFAULT_LIMITS, createChatState, isSendable } from './chat-state.js';
import { applyTexts, renderComposer, renderFeed, renderNewChat } from './chat-view.js';
import { createConversationStorage } from './conversation-storage.js';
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
};

// Действующие лимит длины и срок хранения; до ответа сервера — значения по умолчанию (FR-40).
let limits = DEFAULT_LIMITS;

const conversation = createConversationStorage(() => window.localStorage);
const queue = createSendQueue();
let isDeleting = false;

function render(view) {
  renderFeed({ ...elements, view, texts, onRetry: deliver, onRetryHistory: restoreConversation });
  renderNewChat(elements.newChat, {
    hasConversation: conversation.get() !== null || view.messages.length > 0,
    isBusy: isDeleting || view.status === 'loading',
  });
}

const state = createChatState(render);

const updateComposer = () => renderComposer({ ...elements, texts, max: limits.maxMessageLength });

function renderLimits() {
  elements.aiNotice.textContent = texts.aiNotice(limits.retentionDays);
  elements.privacyNote.textContent = texts.privacyNote(limits.retentionDays);
  updateComposer();
}

// Если настройки недоступны, остаются значения по умолчанию, ошибка не показывается (AC-51).
async function applyPublicSettings() {
  const settings = await loadPublicSettings();
  if (!settings) return;
  limits = settings;
  renderLimits();
}

// Отправка в очереди (FR-25). Если до отправки или во время неё нажали New chat, сообщения
// в ленте уже нет: оно не уходит, а пришедший ответ не попадает в новый разговор.
async function send(id) {
  if (!state.has(id)) return;
  const result = await postMessage({
    text: state.getText(id),
    conversationId: conversation.get(),
    idempotencyKey: state.getKey(id),
  });
  if (!state.has(id)) {
    forgetOrphan(result);
    return;
  }
  if (result.isSent) {
    conversation.set(result.conversationId);
    state.markSent(id, result.reply, result.model);
    return;
  }
  // Разговор истёк: Retry отправит сообщение в новый разговор (FR-24, AC-28).
  if (result.reason === 'expired') conversation.clear();
  state.markFailed(id, result.reason, result.detail);
}

// Первое сообщение было в пути, когда нажали New chat: сервер успел создать разговор,
// которого на странице уже нет. Он удаляется сразу, а не через 7 дней (FR-23).
function forgetOrphan(result) {
  if (result.isSent && result.conversationId !== conversation.get()) {
    deleteConversation(result.conversationId);
  }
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

// Загрузка сохранённого разговора при открытии страницы и по Retry (FR-22, FR-24, AC-30).
async function restoreConversation() {
  const conversationId = conversation.get();
  if (!conversationId) return;
  state.setStatus('loading');
  const result = await loadHistory(conversationId);
  if (result.status === 'ok') {
    state.restore(result.messages, result.truncated, result.model);
  } else if (result.status === 'notFound') {
    conversation.clear();
    state.setStatus('expired');
  } else {
    state.setStatus('loadFailed');
  }
}

// New chat (FR-23): разговор удаляется на сервере, затем лента очищается. Если удалить
// не удалось, лента остаётся, а в ней видна ошибка: посетитель знает, что данные не удалены.
async function startNewChat() {
  const conversationId = conversation.get();
  isDeleting = true;
  state.refresh();
  const { isDeleted } = conversationId
    ? await deleteConversation(conversationId)
    : { isDeleted: true };
  isDeleting = false;
  if (!isDeleted) {
    state.markDeleteFailed();
    return;
  }
  conversation.clear();
  state.reset();
  elements.input.focus();
}

applyTexts(document, texts);
setupThemeToggle(elements.themeToggle, texts);
setupLetteringToggle(document.getElementById('lettering-toggle'), texts);
renderLimits();
applyPublicSettings();
conversation.load();
state.reset();
restoreConversation();

elements.newChat.addEventListener('click', startNewChat);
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
