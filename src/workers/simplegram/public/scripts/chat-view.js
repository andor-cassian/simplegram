// Отрисовка ленты и поля ввода. Тексты сообщений выводятся только через textContent (FR-05, TM-002).

const FAILURE_TEXT_KEYS = {
  offline: 'errorOffline',
  server: 'errorServer',
  rejected: 'errorRejected',
  rateLimited: 'errorRateLimited',
  unavailable: 'errorUnavailable',
  expired: 'errorExpired',
  signedOut: 'errorSignedOut',
};

// Подсказка пустой ленты: обычная или после истёкшего разговора (AC-26, AC-27).
const EMPTY_TEXT_KEYS = { expired: 'conversationExpired' };

function createElement(tag, className, text) {
  const element = document.createElement(tag);
  element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

// Язык сообщения неизвестен, а страница объявлена английской: пустой lang не даёт экранному
// диктору читать его по-английски, dir="auto" выбирает направление письма по тексту (FR-140).
function createMessageText(text) {
  const element = createElement('span', 'message__text', text);
  element.lang = '';
  element.dir = 'auto';
  return element;
}

// После неудачи: повтор, а если сессия закончилась — вход (AC-202).
function renderFailureAction(message, texts, onRetry) {
  if (message.failure === 'signedOut') {
    const link = createElement('a', 'message__retry', texts.signInAgain);
    link.href = '/auth/google/login';
    return link;
  }
  const retry = createElement('button', 'message__retry', texts.retry);
  retry.type = 'button';
  retry.addEventListener('click', () => onRetry(message.id));
  return retry;
}

function renderUserMessage(message, texts, onRetry) {
  const item = createElement('li', 'message');
  item.append(createMessageText(message.text));
  item.dataset.author = 'user';
  item.dataset.status = message.status;
  if (message.status === 'failed') {
    item.append(createElement('span', 'message__status', texts.statusFailed));
    const errorText = message.failureDetail ?? texts[FAILURE_TEXT_KEYS[message.failure]];
    item.append(createElement('span', 'message__error', errorText));
    item.append(renderFailureAction(message, texts, onRetry));
  }
  return item;
}

// Ответ модели помечен меткой «AI» и названием модели (FR-12, FR-158, AI-14). Экранный диктор читает
// «AI reply» и название, а не «AI».
function renderSystemMessage({ reply, model }, texts) {
  const item = createElement('li', 'message');
  item.dataset.author = 'system';
  const label = createElement('span', 'message__label', texts.aiLabel);
  label.setAttribute('aria-hidden', 'true');
  item.append(createElement('span', 'visually-hidden', texts.aiReplyLabel), label);
  if (model) item.append(createElement('span', 'message__model', texts.aiModel(model)));
  item.append(createMessageText(reply));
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
  if (message.reply) items.push(renderSystemMessage(message, texts));
  if (message.status === 'sending') items.push(renderTyping(texts));
  return items;
}

// Строки состояния над сообщениями: загрузка и ошибка загрузки истории (AC-25, AC-30),
// обрезанная история (AC-35).
function renderNotes(view, texts, onRetryHistory) {
  const notes = [];
  if (view.status === 'loading')
    notes.push(createElement('li', 'feed__note', texts.loadingConversation));
  if (view.status === 'loadFailed') {
    const note = createElement('li', 'feed__note feed__note--error', texts.historyLoadFailed);
    const retry = createElement('button', 'message__retry', texts.retry);
    retry.type = 'button';
    retry.addEventListener('click', onRetryHistory);
    note.append(retry);
    notes.push(note);
  }
  if (view.truncated) notes.push(createElement('li', 'feed__note', texts.historyTruncated));
  return notes;
}

export function renderFeed({ feed, list, empty, view, texts, onRetry, onRetryHistory }) {
  const items = view.messages.flatMap((message) => renderExchange(message, texts, onRetry));
  empty.textContent = texts[EMPTY_TEXT_KEYS[view.status] ?? 'emptyFeed'];
  list.replaceChildren(...renderNotes(view, texts, onRetryHistory), ...items);
  feed.scrollTop = feed.scrollHeight;
}

// New chat недоступна, пока разговора нет и лента пуста, а также во время загрузки (FR-185).
export function renderNewChat(button, { hasConversation, isBusy }) {
  button.disabled = !hasConversation || isBusy;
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
