// Отрисовка ленты и поля ввода. Тексты сообщений выводятся только через textContent (FR-05, TM-002).

const FAILURE_TEXT_KEYS = {
  offline: 'errorOffline',
  server: 'errorServer',
  rejected: 'errorRejected',
  rateLimited: 'errorRateLimited',
  unavailable: 'errorUnavailable',
};

function createElement(tag, className, text) {
  const element = document.createElement(tag);
  element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

function renderUserMessage(message, texts, onRetry) {
  const item = createElement('li', 'message', message.text);
  item.dataset.author = 'user';
  item.dataset.status = message.status;
  if (message.status === 'failed') {
    item.append(createElement('span', 'message__status', texts.statusFailed));
    item.append(createElement('span', 'message__error', texts[FAILURE_TEXT_KEYS[message.failure]]));
    const retry = createElement('button', 'message__retry', texts.retry);
    retry.type = 'button';
    retry.addEventListener('click', () => onRetry(message.id));
    item.append(retry);
  }
  return item;
}

// Ответ модели помечен меткой «AI» (FR-12, AI-14). Экранный диктор читает «AI reply», а не «AI».
function renderSystemMessage(reply, texts) {
  const item = createElement('li', 'message');
  item.dataset.author = 'system';
  const label = createElement('span', 'message__label', texts.aiLabel);
  label.setAttribute('aria-hidden', 'true');
  item.append(
    createElement('span', 'visually-hidden', texts.aiReplyLabel),
    label,
    createElement('span', 'message__text', reply),
  );
  return item;
}

// Индикатор ожидания ответа модели (FR-15, AC-15).
function renderTyping(texts) {
  const item = createElement('li', 'message message--typing', texts.typing);
  item.dataset.status = 'typing';
  return item;
}

function renderExchange(message, texts, onRetry) {
  const items = [renderUserMessage(message, texts, onRetry)];
  if (message.reply) items.push(renderSystemMessage(message.reply, texts));
  if (message.status === 'sending') items.push(renderTyping(texts));
  return items;
}

export function renderFeed({ feed, list, messages, texts, onRetry }) {
  const items = messages.flatMap((message) => renderExchange(message, texts, onRetry));
  list.replaceChildren(...items);
  feed.scrollTop = feed.scrollHeight;
}

export function renderComposer({ input, sendButton, counter, hint, texts, max }) {
  const length = input.value.trim().length;
  const isTooLong = length > max;
  counter.textContent = texts.counter(length, max);
  hint.textContent = isTooLong ? texts.hintTooLong : '';
  input.setAttribute('aria-invalid', String(isTooLong));
  sendButton.disabled = length === 0 || isTooLong;
}

export function applyTexts(root, texts) {
  root.querySelectorAll('[data-i18n]').forEach((element) => {
    element.textContent = texts[element.dataset.i18n];
  });
  root.querySelectorAll('[data-i18n-label]').forEach((element) => {
    element.setAttribute('aria-label', texts[element.dataset.i18nLabel]);
  });
}
