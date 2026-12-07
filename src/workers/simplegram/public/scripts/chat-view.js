// Отрисовка ленты и поля ввода. Тексты сообщений выводятся только через textContent (FR-05, TM-002).

const FAILURE_TEXT_KEYS = {
  offline: 'errorOffline',
  server: 'errorServer',
  rejected: 'errorRejected',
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
  if (message.status === 'sending') {
    item.append(createElement('span', 'message__status', texts.statusSending));
  }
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

function renderSystemMessage(reply) {
  const item = createElement('li', 'message', reply);
  item.dataset.author = 'system';
  return item;
}

export function renderFeed({ feed, list, messages, texts, onRetry }) {
  const items = messages.flatMap((message) => {
    const userItem = renderUserMessage(message, texts, onRetry);
    return message.reply ? [userItem, renderSystemMessage(message.reply)] : [userItem];
  });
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
