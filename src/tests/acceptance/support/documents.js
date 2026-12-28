// Помощники приёмочных тестов документов (не тесты). Изменять только по явному запросу инженера
// (DEV-03). Добавлены с разрешения инженера 2026-12-28.
//
// D1 — настоящая локальная база, Durable Object обработки — настоящий. Подменяются Workers AI и
// Vectorize (TEST-05): второго в локальном окружении Cloudflare нет.

import { env } from 'cloudflare:workers';
import { applyD1Migrations, runInDurableObject } from 'cloudflare:test';
import { expect, vi } from 'vitest';
import {
  documentDetailsSchema,
  documentListSchema,
  documentSchema,
} from '../../../contracts/generated/simplegram.js';
import { requestWith } from '../../support/session.js';
import { API } from './api.js';

export const DOCUMENTS = `${API}/admin/documents`;
export const EMBEDDING_ID = '@cf/baai/bge-m3';

export const createTables = () => applyD1Migrations(env.DOCUMENTS, env.DOCUMENT_MIGRATIONS);

// Векторы в памяти: тест видит, что записано и что удалено.
export function fakeVectors() {
  const stored = new Map();
  return {
    stored,
    upsert: vi.fn(async (vectors) => vectors.forEach((vector) => stored.set(vector.id, vector))),
    deleteByIds: vi.fn(async (ids) => ids.forEach((id) => stored.delete(id))),
  };
}

// Ответ bge-m3: по 1 024 числа на текст, без usage. Функция из очереди вызывается вместо ответа.
export function fakeEmbeddings(...queue) {
  return {
    run: vi.fn(async (_model, { text }) => {
      const next = queue.shift();
      if (next) return next();
      return { data: text.map(() => new Array(1024).fill(0.1)), shape: [text.length, 1024] };
    }),
  };
}
export const failing =
  (message = 'model is down') =>
  () => {
    throw new Error(message);
  };

// Обработка идёт по будильнику объекта, у него нет запроса с заглушками: они ставятся в env самого
// объекта перед началом работы.
export function documentBindings({ ai = fakeEmbeddings(), vectors = fakeVectors() } = {}) {
  const real = env.DOCUMENT_PROCESSORS;
  const fakes = { AI: ai, DOCUMENT_VECTORS: vectors };
  const get = (id) => ({
    async start(job) {
      const stub = real.get(id);
      await runInDurableObject(stub, (instance) => {
        instance.env = { ...env, ...fakes };
      });
      return stub.start(job);
    },
  });
  return {
    ...env,
    ...fakes,
    DOCUMENT_PROCESSORS: { idFromName: (name) => real.idFromName(name), get },
  };
}

export function uploadForm(name, content, { replace = false } = {}) {
  const body = new FormData();
  body.append('file', new File([content], name));
  if (replace) body.append('replace', 'true');
  return { method: 'POST', body };
}

// Запросы от имени одного человека с одними заглушками.
export function documentsClient(cookie, bindings) {
  const send = (path, init) => requestWith(cookie, `${DOCUMENTS}${path}`, init, { bindings });
  const parsed = async (schema, response) => schema.parse(await response.json());
  const list = async () => parsed(documentListSchema, await send(''));
  return {
    send,
    list,
    upload: (name, content, options) => send('', uploadForm(name, content, options)),
    read: async (id) => parsed(documentDetailsSchema, await send(`/${id}`)),
    remove: (id) => send(`/${id}`, { method: 'DELETE' }),
    process: (id) => send(`/${id}/process`, { method: 'POST' }),
    saveChunking: (body) =>
      send('/chunking', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }),
    accepted: async (response) => {
      expect(response.status).toBe(202);
      return parsed(documentSchema, response);
    },
    // Ждёт, пока документ с таким именем не придёт в состояние status.
    async settled(name, status = 'ready') {
      return vi.waitFor(
        async () => {
          const found = (await list()).documents.find((document) => document.name === name);
          expect(found?.status).toBe(status);
          return found;
        },
        { timeout: 12_000, interval: 20 },
      );
    },
  };
}

export const storedRows = async (table) =>
  (await env.DOCUMENTS.prepare(`SELECT * FROM ${table}`).all()).results;
// Чанки, которые находит полнотекстовый индекс.
export const indexed = async (word) =>
  (
    await env.DOCUMENTS.prepare(
      `SELECT chunks.id FROM chunks_index JOIN chunks ON chunks.number = chunks_index.rowid
       WHERE chunks_index MATCH ?`,
    )
      .bind(word)
      .all()
  ).results;

export const SHIPS = `# Imperial ships

## Imperial I

The Imperial I is 1,600 meters long. It carries TIE/ln fighters.

## Imperial II

The Imperial II has stronger shields. Its price is 150,000,000 credits.
`;
// Документ из numbers разделов: по чанку на раздел.
export const longDocument = (sections) =>
  `# Long\n${Array.from({ length: sections }, (_, i) => `\n## Part ${i + 1}\n\nText of part ${i + 1}.\n`).join('')}`;
