// Отрисовка страницы «User chats». Имена, почта и сообщения выводятся только через textContent (TM-002).

import { renderFeed } from '../chat-view.js';

const byId = (id) => document.getElementById(id);
const VIEWS = ['users', 'user', 'chat'];
const formatTime = (iso) =>
  new Date(iso).toLocaleString('en', { dateStyle: 'medium', timeStyle: 'short' });

// Показывает один из трёх видов. Фокус — на его заголовок: прежняя кнопка уже скрыта (A11Y-03).
export function showView(name, { focus = true } = {}) {
  VIEWS.forEach((view) => (byId(`${view}-view`).hidden = view !== name));
  if (!focus) return;
  byId(`${name}-title`).focus();
  window.scrollTo(0, 0);
}

// Состояние вида: 'loading' | 'failed' | 'ready'.
export function setLoadState(name, state) {
  byId(`${name}-loading`).hidden = state !== 'loading';
  byId(`${name}-error`).hidden = state !== 'failed';
}

export const setStatus = (text) => (byId('chats-status').textContent = text);

function createItem({ title, details, onOpen }) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'chats__item';
  for (const [name, text] of Object.entries({ title, details })) {
    const line = document.createElement('span');
    line.className = `chats__item-${name}`;
    line.textContent = text;
    button.append(line);
  }
  button.addEventListener('click', onOpen);
  const item = document.createElement('li');
  item.append(button);
  return item;
}

const nameOf = ({ name, email }) => name ?? email;
const joined = (...parts) => parts.filter(Boolean).join(' · ');

export function renderUsers({ users, nextCursor, isReady }, texts, onOpen) {
  const items = users.map((user) =>
    createItem({
      title: user.isSelf ? `${nameOf(user)} (${texts.you})` : nameOf(user),
      details: joined(
        user.name && user.email,
        texts.chatCount(user.conversationCount),
        texts.lastSignIn(formatTime(user.lastLoginAt)),
      ),
      onOpen: () => onOpen(user),
    }),
  );
  byId('users-list').replaceChildren(...items);
  byId('users-empty').hidden = !isReady || users.length > 0;
  byId('users-more').hidden = !isReady || nextCursor === null;
}

export function renderUser(user, texts) {
  byId('user-title').textContent = nameOf(user);
  byId('user-details').textContent = joined(
    user.name && user.email,
    texts.lastSignIn(formatTime(user.lastLoginAt)),
  );
  byId('delete-user').hidden = user.isSelf;
}

// chats null — список ещё не загружен.
export function renderUserChats(chats, texts, onOpen) {
  const items = (chats ?? []).map((chat) =>
    createItem({
      title: texts.chatTitle(formatTime(chat.startedAt)),
      details: texts.lastMessage(formatTime(chat.lastMessageAt)),
      onOpen: () => onOpen(chat),
    }),
  );
  byId('user-chats').replaceChildren(...items);
  byId('user-empty').hidden = chats === null || chats.length > 0;
}

export function renderChatHead(user, chat, texts) {
  byId('chat-title').textContent = texts.chatTitle(formatTime(chat.startedAt));
  byId('chat-details').textContent = joined(
    nameOf(user),
    texts.lastMessage(formatTime(chat.lastMessageAt)),
  );
}

export function renderTranscript({ messages, truncated, model }, texts) {
  const view = {
    status: 'ready',
    truncated,
    messages: messages.map((pair) => ({ ...pair, model, status: 'sent' })),
  };
  const [feed, list, empty] = ['transcript', 'transcript-list', 'transcript-empty'].map(byId);
  renderFeed({ feed, list, empty, view, texts });
}

// Окно подтверждения; true — удалить. Esc и Cancel — false, фокус возвращает само окно (AC-224).
export function confirmDeletion({ title, text, action }) {
  const dialog = byId('confirm');
  byId('confirm-title').textContent = title;
  byId('confirm-text').textContent = text;
  byId('confirm-delete').textContent = action;
  dialog.returnValue = '';
  dialog.showModal();
  return new Promise((resolve) => {
    dialog.addEventListener('close', () => resolve(dialog.returnValue === 'delete'), {
      once: true,
    });
  });
}
