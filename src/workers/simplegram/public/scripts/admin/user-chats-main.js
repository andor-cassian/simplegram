// Страница «User chats» (docs/specs/user-chats.md): список пользователей → чаты → чат, удаление.

import { userChatsEn as texts } from '../../i18n/user-chats-en.js';
import { loadUser } from '../account-api.js';
import { setupSignOut, showUser } from '../account-header.js';
import { applyTexts } from '../chat-view.js';
import { setupLetteringToggle } from '../lettering.js';
import { setupThemeToggle } from '../theme.js';
import { deleteChat, deleteUser, loadChat, loadUserChats, searchUsers } from './user-chats-api.js';
import {
  confirmDeletion,
  renderChatHead,
  renderTranscript,
  renderUser,
  renderUserChats,
  renderUsers,
  setLoadState,
  setStatus,
  showView,
} from './user-chats-view.js';

const byId = (id) => document.getElementById(id);
const NO_MESSAGES = { messages: [], truncated: false };

let list = { query: '', users: [], nextCursor: null, isReady: false };
let openedUser = null;
// null — список чатов ещё не загружен.
let openedChats = null;
let openedChat = null;
// Номер последней загрузки: ответ, пришедший после перехода, отбрасывается.
let lastLoad = 0;

// Загрузка вида. Возвращает результат или null, если он уже не нужен или показана ошибка.
async function load(view, request) {
  lastLoad += 1;
  const current = lastLoad;
  setLoadState(view, 'loading');
  const result = await request();
  if (current !== lastLoad) {
    setLoadState(view, 'ready');
    return null;
  }
  if (result.status === 'denied') window.location.replace('/');
  setLoadState(view, result.status === 'failed' ? 'failed' : 'ready');
  return ['ok', 'notFound'].includes(result.status) ? result : null;
}

const showList = () => renderUsers(list, texts, openUser);

async function loadPage() {
  const { query, nextCursor } = list;
  byId('users-more').disabled = true;
  const result = await load('users', () => searchUsers({ query, cursor: nextCursor }));
  byId('users-more').disabled = false;
  if (!result) return;
  const users = [...list.users, ...result.body.users];
  list = { query, users, nextCursor: result.body.nextCursor, isReady: true };
  showList();
}

function reloadList(query = list.query) {
  list = { query, users: [], nextCursor: null, isReady: false };
  showList();
  return loadPage();
}

async function loadChats() {
  openedChats = null;
  renderUserChats(null, texts);
  const result = await load('user', () => loadUserChats(openedUser.id));
  if (result?.status === 'notFound') backToUsers(texts.userGone);
  else if (result) {
    openedChats = result.body.conversations;
    renderUserChats(openedChats, texts, openChat);
  }
}

function openUser(user, status = '') {
  openedUser = user;
  setStatus(status);
  renderUser(user, texts);
  showView('user');
  return loadChats();
}

// Число чатов и состав списка могли измениться, поэтому он загружается заново.
function backToUsers(status = '') {
  setStatus(status);
  showView('users');
  return reloadList();
}

async function loadTranscript() {
  renderTranscript(NO_MESSAGES, texts);
  const result = await load('chat', () => loadChat(openedChat.id));
  if (result?.status === 'notFound') openUser(openedUser, texts.chatGone);
  else if (result) renderTranscript(result.body, texts);
}

function openChat(chat) {
  openedChat = chat;
  setStatus('');
  renderChatHead(openedUser, chat, texts);
  showView('chat');
  return loadTranscript();
}

// Удаление после подтверждения. Уже удалённое (404) — тот же результат.
async function removeAfterConfirm(button, dialog, request) {
  if (!(await confirmDeletion(dialog))) return false;
  button.disabled = true;
  setStatus(texts.deleting);
  const { status } = await request();
  button.disabled = false;
  if (status === 'denied') window.location.replace('/');
  if (status === 'failed') setStatus(texts.deleteFailed);
  return status === 'ok' || status === 'notFound';
}

async function removeChat({ currentTarget }) {
  const { id } = openedChat;
  const dialog = {
    title: texts.deleteChatTitle,
    text: texts.deleteChatText,
    action: texts.deleteChat,
  };
  if (await removeAfterConfirm(currentTarget, dialog, () => deleteChat(id))) {
    openUser(openedUser, texts.chatDeleted);
  }
}

async function removeUser({ currentTarget }) {
  const { id, name, email, conversationCount } = openedUser;
  const chats = openedChats?.length ?? conversationCount;
  const dialog = {
    title: texts.deleteUserTitle,
    text: texts.deleteUserText(name ? `${name} (${email})` : email, chats),
    action: texts.deleteUser,
  };
  if (await removeAfterConfirm(currentTarget, dialog, () => deleteUser(id))) {
    backToUsers(texts.userDeleted);
  }
}

// Шапка: сбой её загрузки не мешает странице.
async function loadAccount() {
  const result = await loadUser();
  if (result.status === 'ok') showUser(result.user);
}

applyTexts(document, texts);
setupThemeToggle(byId('theme-toggle'), texts);
setupLetteringToggle(byId('lettering-toggle'), texts);
setupSignOut();

byId('search-form').addEventListener('submit', (event) => {
  event.preventDefault();
  setStatus('');
  reloadList(byId('search-input').value.trim());
});
byId('users-more').addEventListener('click', loadPage);
byId('users-retry').addEventListener('click', loadPage);
byId('user-retry').addEventListener('click', loadChats);
byId('chat-retry').addEventListener('click', loadTranscript);
byId('user-back').addEventListener('click', () => backToUsers());
byId('chat-back').addEventListener('click', () => openUser(openedUser));
byId('delete-user').addEventListener('click', removeUser);
byId('delete-chat').addEventListener('click', removeChat);

showView('users', { focus: false });
loadAccount();
loadPage();
