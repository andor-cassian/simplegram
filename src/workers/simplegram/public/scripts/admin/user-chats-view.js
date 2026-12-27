// Отрисовка страницы «User chats». Имена, почта и сообщения выводятся только через textContent (TM-002).

import { renderFeed } from '../chat-view.js';
import { createItem, formatTime, joined } from './list-views.js';

const byId = (id) => document.getElementById(id);
export const setStatus = (text) => (byId('chats-status').textContent = text);

const nameOf = ({ name, email }) => name ?? email;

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
