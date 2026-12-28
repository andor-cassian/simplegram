// Отрисовка страницы «Manage Documents». Имена и тексты документов выводятся только через textContent
// (TM-002).

import { formatTime, joined } from './list-views.js';

const byId = (id) => document.getElementById(id);

function createElement(tag, className, text = '') {
  const element = document.createElement(tag);
  element.className = className;
  element.textContent = text;
  return element;
}

const sizeAndDate = ({ sizeBytes, uploadedAt }, texts) =>
  joined(texts.size(sizeBytes), texts.uploadedAt(formatTime(uploadedAt)));

const totals = ({ chunkCount, vectorCount, processingMs, neurons }, texts) =>
  joined(
    texts.chunkCount(chunkCount),
    texts.vectorCount(vectorCount),
    texts.seconds(processingMs),
    texts.neurons(neurons),
  );

function createProgress({ chunkCount, vectorCount }, texts) {
  const label = chunkCount === null ? texts.splitting : texts.embedding(vectorCount, chunkCount);
  const progress = createElement('progress', 'documents__progress');
  progress.setAttribute('aria-label', label);
  // Без value шкала показывает, что работа идёт, но объём ещё не известен.
  if (chunkCount !== null) {
    progress.max = chunkCount;
    progress.value = vectorCount;
  }
  return [progress, createElement('p', 'chats__details', label)];
}

function createState(item, texts) {
  const { status, failure } = item;
  const line = createElement('p', 'documents__state');
  const badge = createElement('span', 'documents__status', texts.statuses[status]);
  badge.dataset.status = status;
  line.append(badge);
  if (status === 'ready') line.append(createElement('span', '', totals(item, texts)));
  if (status === 'failed') line.append(createElement('span', '', texts.failures[failure]));
  return status === 'processing' ? [line, ...createProgress(item, texts)] : [line];
}

const isOutdated = (item, chunking) =>
  item.status === 'ready' &&
  (item.chunkSize !== chunking.chunkSize || item.overlap !== chunking.overlap);

function createNotes(item, chunking, texts) {
  const notes = [];
  if (item.hasPreviousVersion) notes.push(texts.hasPreviousVersion);
  if (isOutdated(item, chunking)) notes.push(texts.otherChunking(item.chunkSize, item.overlap));
  return notes.map((note) => createElement('p', 'chats__details', note));
}

// action — имя кнопки: по нему фокус возвращается после обновления строки.
function createAction({ action, text, name, className = '', onClick }, texts) {
  const button = createElement(
    'button',
    `admin__button admin__button--small ${className}`.trim(),
    text,
  );
  button.type = 'button';
  button.dataset.action = action;
  button.setAttribute('aria-label', texts.actionFor(text, name));
  button.addEventListener('click', onClick);
  return button;
}

function createActions(item, chunking, { texts, onProcess, onDelete }) {
  const { name, status } = item;
  const actions = createElement('div', 'admin__actions');
  const process = { action: 'process', name, onClick: (event) => onProcess(item, event) };
  if (status === 'failed') actions.append(createAction({ ...process, text: texts.retry }, texts));
  if (isOutdated(item, chunking)) {
    actions.append(createAction({ ...process, text: texts.processAgain }, texts));
  }
  const remove = {
    action: 'delete',
    name,
    text: texts.delete,
    className: 'chats__danger',
    onClick: (event) => onDelete(item, event),
  };
  actions.append(createAction(remove, texts));
  return actions;
}

function createRow(item, chunking, handlers) {
  const { texts, onOpen } = handlers;
  const row = createElement('li', 'documents__item');
  const open = createElement('button', 'documents__name', item.name);
  open.type = 'button';
  open.dataset.action = 'open';
  open.addEventListener('click', () => onOpen(item));
  row.append(
    open,
    createElement('p', 'chats__details', sizeAndDate(item, texts)),
    ...createState(item, texts),
    ...createNotes(item, chunking, texts),
    createActions(item, chunking, handlers),
  );
  return row;
}

// Список обновляется раз в секунду, поэтому неизменившиеся строки остаются прежними, а фокус
// возвращается на ту же кнопку (A11Y-03).
let shown = new Map();

function focusedAction() {
  const focused = document.activeElement;
  for (const [id, { row }] of shown) {
    if (row.contains(focused)) return { id, action: focused.dataset.action };
  }
  return null;
}

export function renderDocuments(documents, chunking, handlers) {
  const focus = focusedAction();
  shown = new Map(
    documents.map((item) => {
      const key = JSON.stringify([item, chunking]);
      const previous = shown.get(item.id);
      return [
        item.id,
        previous?.key === key ? previous : { key, row: createRow(item, chunking, handlers) },
      ];
    }),
  );
  byId('documents-list').replaceChildren(...[...shown.values()].map(({ row }) => row));
  byId('documents-empty').hidden = documents.length > 0;
  if (focus) {
    const row = shown.get(focus.id)?.row;
    row?.querySelector(`[data-action="${focus.action}"]`)?.focus({ preventScroll: true });
  }
}

export function renderUploadResults(results, texts) {
  const items = results.map(({ name, text, isError }) => {
    const className = isError ? 'field__error' : 'field__range';
    return createElement('li', className, texts.uploadResult(name, text));
  });
  byId('upload-results').replaceChildren(...items);
}

function createPart(title, ...content) {
  const part = createElement('details', 'stats__part');
  part.append(createElement('summary', 'stats__part-title', title), ...content);
  return part;
}

// Обновляется и во время обработки: сколько чанков из всех уже загружено.
export function renderDocumentHead(item, texts) {
  byId('document-title').textContent = item.name;
  byId('document-details').textContent = joined(
    sizeAndDate(item, texts),
    texts.statuses[item.status],
    item.status === 'ready' && totals(item, texts),
  );
  byId('chunks-title').textContent =
    item.chunkCount === null ? texts.splitting : texts.chunksTitle(item);
}

// body null — документ ещё не загружен.
export function renderDocument(body, texts) {
  const source = body
    ? [createPart(texts.source, createElement('pre', 'stats__text', body.text))]
    : [];
  const chunks = (body?.chunks ?? []).map((chunk) =>
    createPart(
      texts.chunkTitle(chunk),
      createElement('p', 'stats__role', texts.keywords(chunk.keywords)),
      createElement('pre', 'stats__text', chunk.text),
    ),
  );
  byId('document-source').replaceChildren(...source);
  byId('chunks-title').hidden = body === null;
  byId('document-chunks').replaceChildren(...chunks);
}
