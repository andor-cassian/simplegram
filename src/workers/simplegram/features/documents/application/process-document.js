// Один шаг обработки документа (FR-245): нарезка, порция эмбеддингов или завершение. Состояние — в базе,
// поэтому после сбоя работа продолжается с места остановки, готовые чанки второй раз не считаются.
//
// Порты: store, vectors, embed(chunks) → { ok, vectors } | { ok: false, isLimitReached }, tokenizer, now.

import { billedTokens } from '../domain/billed-tokens.js';
import { chunkDocument } from '../domain/chunk-document.js';
import { FAILURE, STATUS, chunkIds } from '../domain/document-rules.js';

// Порция: ход виден на шкале, а сбой не теряет много работы.
export const CHUNKS_PER_STEP = 20;

export class ProcessingError extends Error {
  constructor(reason) {
    super(reason);
    this.name = 'ProcessingError';
    this.reason = reason;
  }
}

async function splitIntoChunks(document, { store, tokenizer }) {
  const text = await store.text(document.id);
  if (text === null) return;
  const { name: fileName, chunkSize, overlap } = document;
  const chunks = chunkDocument({ text, fileName, chunkSize, overlap }, tokenizer);
  await store.saveChunks(document.id, chunks);
}

async function embedPortion(document, chunks, { store, vectors, embed, now }) {
  const startedAt = now();
  const result = await embed(chunks);
  if (!result.ok) {
    throw new ProcessingError(result.isLimitReached ? FAILURE.neuronLimit : FAILURE.model);
  }
  const ids = chunks.map(({ id }) => id);
  await vectors.save(document.id, ids, result.vectors);
  const isStored = await store.markVectors(document.id, {
    ids,
    tokens: billedTokens(chunks.map((chunk) => chunk.tokens)),
    durationMs: now() - startedAt,
  });
  // Документ удалили, пока отвечала модель: его векторы никому не нужны.
  if (!isStored) await vectors.remove(ids);
  return isStored;
}

// → { status: 'more' } | { status: 'done', oldVectorIds } | { status: 'gone' }.
export async function processStep(documentId, ports) {
  const { store } = ports;
  const document = await store.find(documentId);
  if (document?.status !== STATUS.processing) return { status: 'gone' };
  if (document.chunkCount === null) {
    await splitIntoChunks(document, ports);
    return { status: 'more' };
  }
  const chunks = await store.nextWithoutVector(documentId, CHUNKS_PER_STEP);
  if (chunks.length > 0) {
    return { status: (await embedPortion(document, chunks, ports)) ? 'more' : 'gone' };
  }
  const versions = await store.versions(document.name);
  const old = versions.filter(({ id, status }) => id !== documentId && status === STATUS.ready);
  if (!(await store.makeReady(documentId, document.name))) return { status: 'gone' };
  return { status: 'done', oldVectorIds: old.flatMap(chunkIds) };
}
