// Связывает состояние, отрисовку и клиент API.

import { en as texts } from '../i18n/en.js';
import { postMessage } from './api-client.js';
import { MAX_MESSAGE_LENGTH, createChatState, isSendable } from './chat-state.js';
import { applyTexts, renderComposer, renderFeed } from './chat-view.js';
import { setupThemeToggle } from './theme.js';

const elements = {
  feed: document.getElementById('feed'),
  list: document.getElementById('feed-list'),
  form: document.getElementById('composer'),
  input: document.getElementById('message-input'),
  sendButton: document.getElementById('send-button'),
  counter: document.getElementById('message-counter'),
  hint: document.getElementById('message-hint'),
  themeToggle: document.getElementById('theme-toggle'),
};

const state = createChatState((messages) =>
  renderFeed({ feed: elements.feed, list: elements.list, messages, texts, onRetry: deliver }),
);

const updateComposer = () => renderComposer({ ...elements, texts, max: MAX_MESSAGE_LENGTH });

async function deliver(id) {
  state.markSending(id);
  const result = await postMessage(state.getText(id));
  if (result.isSent) {
    state.markSent(id, result.reply);
  } else {
    state.markFailed(id, result.reason);
  }
}

function submitMessage() {
  const text = elements.input.value;
  if (!isSendable(text)) return;
  elements.input.value = '';
  updateComposer();
  elements.input.focus();
  deliver(state.addMessage(text));
}

applyTexts(document, texts);
setupThemeToggle(elements.themeToggle, texts);
updateComposer();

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
