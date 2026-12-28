// Страница «Manage documents» (docs/specs/manage-documents.md): список с ходом обработки → документ.

import { documentsEn as texts } from '../../i18n/documents-en.js';
import { loadUser } from '../account-api.js';
import { setupSignOut, showUser } from '../account-header.js';
import { applyTexts } from '../chat-view.js';
import { setupLetteringToggle } from '../lettering.js';
import { setupThemeToggle } from '../theme.js';
import {
  deleteDocument,
  loadDocument,
  loadDocuments,
  processDocument,
  saveChunking,
} from './documents-api.js';
import { setupChunking } from './documents-chunking.js';
import { setupUpload } from './documents-upload.js';
import { renderDocument, renderDocumentHead, renderDocuments } from './documents-view.js';
import { createLoader, showOneOf } from './list-views.js';
import { confirmDeletion, setStatus } from './user-chats-view.js';

const POLL_MS = 1000;
// Сервер не ответил: спрашиваем реже.
const POLL_AFTER_ERROR_MS = 5000;

const byId = (id) => document.getElementById(id);
const load = createLoader();
const showView = (name, options) => showOneOf(['documents', 'document'], name, options);

let documents = [];
let openedDocument = null;
let pollTimer = null;
// Номер последнего запроса списка: опоздавший ответ не затирает более новый.
let lastRefresh = 0;

const showChunking = setupChunking({
  texts,
  save: saveChunking,
  onSaved: () => {
    setStatus(texts.chunkingSaved);
    refresh();
  },
  // «Saved.» рядом с новой несохранённой правкой обманывало бы.
  onEdited: () => setStatus(''),
});

// Диктор узнаёт только об итоге, а не о каждом шаге шкалы.
function announce(next) {
  const before = new Map(documents.map(({ id, status }) => [id, status]));
  for (const { id, name, status } of next) {
    if (before.get(id) !== 'processing' || status === 'processing') continue;
    setStatus(status === 'ready' ? texts.documentReady(name) : texts.documentFailed(name));
  }
}

// Открытый документ, пока он обрабатывается: число загруженных чанков растёт вместе со списком. Текст и
// чанки загружаются заново, только когда документ нарезан.
function updateOpened(next) {
  if (byId('document-view').hidden) return;
  const item = next.find(({ id }) => id === openedDocument.id);
  if (!item) return;
  const isSplit = openedDocument.chunkCount === null && item.chunkCount !== null;
  openedDocument = item;
  renderDocumentHead(item, texts);
  if (isSplit) refreshDocument();
}

function showList({ documents: next, chunking }) {
  announce(next);
  documents = next;
  showChunking(chunking);
  renderDocuments(next, chunking, {
    texts,
    onOpen: openDocument,
    onProcess: startAgain,
    onDelete: removeDocument,
  });
  updateOpened(next);
}

// Запрос раз в секунду, только пока есть что показывать: вкладка видна, а на экране список или документ,
// который обрабатывается (FR-238).
const shownDocuments = () => (byId('document-view').hidden ? documents : [openedDocument]);

function schedule(delay) {
  clearTimeout(pollTimer);
  const isNeeded =
    !document.hidden && shownDocuments().some(({ status }) => status === 'processing');
  if (isNeeded) pollTimer = setTimeout(refresh, delay);
}

async function refresh() {
  clearTimeout(pollTimer);
  lastRefresh += 1;
  const current = lastRefresh;
  const { status, body } = await loadDocuments();
  if (current !== lastRefresh) return;
  if (status === 'denied') window.location.replace('/');
  if (status === 'ok') showList(body);
  schedule(status === 'ok' ? POLL_MS : POLL_AFTER_ERROR_MS);
}

// Первая загрузка: с «Loading…» и Retry вместо списка.
async function loadList() {
  const result = await load('documents', loadDocuments);
  if (result?.status !== 'ok') return;
  showList(result.body);
  schedule(POLL_MS);
}

async function startAgain({ id }, { currentTarget }) {
  currentTarget.disabled = true;
  setStatus('');
  const { status } = await processDocument(id);
  currentTarget.disabled = false;
  if (status === 'denied') window.location.replace('/');
  if (status === 'failed') setStatus(texts.processFailed);
  if (status === 'notFound') setStatus(texts.documentGone);
  await refresh();
}

async function removeDocument({ id, name }, { currentTarget }) {
  const dialog = {
    title: texts.deleteTitle,
    text: texts.deleteText(name),
    action: texts.deleteAction,
  };
  if (!(await confirmDeletion(dialog))) return;
  currentTarget.disabled = true;
  setStatus(texts.deleting);
  const { status } = await deleteDocument(id);
  currentTarget.disabled = false;
  if (status === 'denied') window.location.replace('/');
  // Уже удалённый (404) — тот же результат.
  const isGone = status === 'ok' || status === 'notFound';
  setStatus(isGone ? texts.deleted : texts.deleteFailed);
  await refresh();
  // Кнопка исчезла вместе со строкой.
  if (isGone) byId('documents-title').focus();
}

async function refreshDocument() {
  renderDocument(null, texts);
  const result = await load('document', () => loadDocument(openedDocument.id));
  if (result?.status === 'notFound') backToList(texts.documentGone);
  else if (result) {
    openedDocument = result.body.document;
    renderDocumentHead(openedDocument, texts);
    renderDocument(result.body, texts);
    schedule(POLL_MS);
  }
}

function openDocument(item) {
  openedDocument = item;
  setStatus('');
  renderDocumentHead(item, texts);
  showView('document');
  return refreshDocument();
}

function backToList(status = '') {
  setStatus(status);
  showView('documents');
  return refresh();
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
setupUpload({ texts, onUploaded: refresh });

byId('documents-retry').addEventListener('click', loadList);
byId('document-retry').addEventListener('click', refreshDocument);
byId('document-back').addEventListener('click', () => backToList());
document.addEventListener('visibilitychange', () => schedule(0));

showView('documents', { focus: false });
loadAccount();
loadList();
