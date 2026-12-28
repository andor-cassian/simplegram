// Помощники приёмочных тестов ответов по документам (не тесты). Изменять только по явному запросу
// инженера (DEV-03). Добавлены с разрешения инженера в спринте 12.
//
// Подменяются Workers AI и Vectorize (TEST-05). База D1 с индексом FTS5 — настоящая локальная.

import { env } from 'cloudflare:workers';
import { vi } from 'vitest';
import { scriptedAi } from './api.js';
import { EMBEDDING_ID, documentBindings, documentsClient, fakeVectors } from './documents.js';

export const RERANKER_ID = '@cf/baai/bge-reranker-base';
export const DOCUMENTS_TAG = '<documents>';

// Оценка чанка: относится к вопросу, если в нём есть слово из words.
const scoresBy = (words) => (contexts) =>
  contexts.map(({ text }, id) => ({
    id,
    score: words.some((word) => text.includes(word)) ? 0.9 : 0.01,
  }));

// Workers AI с тремя моделями: эмбеддинги, переранжирование и ответы чата из очереди replies.
export function searchAi({ replies, relevant = [], embed, rerank } = {}) {
  const chat = scriptedAi(replies ? { replies } : {});
  const score = scoresBy(relevant);
  return {
    chat,
    run: vi.fn(async (model, input) => {
      if (model === EMBEDDING_ID) {
        if (embed) return embed();
        return { data: input.text.map(() => new Array(1024).fill(0.1)) };
      }
      if (model === RERANKER_ID) return rerank ? rerank() : { response: score(input.contexts) };
      return chat.run(model, input);
    }),
  };
}
export const callsOf = (ai, id) => ai.run.mock.calls.filter(([model]) => model === id);

// Vectorize, который на любой вектор отдаёт все записанные чанки.
export function searchableVectors(extra = {}) {
  const vectors = fakeVectors();
  const query = async () => ({ matches: [...vectors.stored.keys()].map((id) => ({ id })) });
  return Object.assign(vectors, { query: vi.fn(query), ...extra });
}

// Загружает документы от имени админа и ждёт готовности.
export async function uploadReady(cookie, vectors, files) {
  const client = documentsClient(cookie, documentBindings({ vectors }));
  for (const [name, content] of Object.entries(files)) {
    await client.accepted(await client.upload(name, content));
    await client.settled(name);
  }
  return client;
}
export const chatBindings = (vectors) => ({ DOCUMENTS: env.DOCUMENTS, DOCUMENT_VECTORS: vectors });

export const documentsBlock = ({ messages }) =>
  messages.find(({ role, content }) => role === 'user' && content.startsWith(DOCUMENTS_TAG));
export const toolNames = ({ tools = [] }) => tools.map(({ function: { name } }) => name);
