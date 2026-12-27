// Помощники приёмочных тестов статистики (не тесты). Изменять только по явному запросу инженера
// (DEV-03). Добавлены с разрешения инженера 2026-12-27.

import { env } from 'cloudflare:workers';
import {
  createExecutionContext,
  runInDurableObject,
  waitOnExecutionContext,
} from 'cloudflare:test';
import {
  statisticsCallSchema,
  statisticsCallsSchema,
  statisticsDaySchema,
  statisticsDaysSchema,
} from '../../../contracts/generated/simplegram.js';
import { requestWith } from '../../support/session.js';
import { API, compressionSettled, useModel } from './api.js';
import { freeLimiter, jsonPost } from './user-chats.js';

export const STATISTICS = `${API}/admin/statistics`;
// Цена Llama 4 Scout, нейронов за миллион токенов (ADR-0004).
const PRICE = { input: 24_545, output: 77_273 };
export const neurons = (input, output) => (input * PRICE.input + output * PRICE.output) / 1_000_000;

export const read = (cookie, path) => requestWith(cookie, `${STATISTICS}${path}`);
const parsed = async (schema, cookie, path) =>
  schema.parse(await (await read(cookie, path)).json());
export const readDays = (cookie) => parsed(statisticsDaysSchema, cookie, '/days');
export const readDay = (cookie, day) => parsed(statisticsDaySchema, cookie, `/days/${day}`);
export const readCalls = (cookie, day, cursor) =>
  parsed(statisticsCallsSchema, cookie, `/days/${day}/calls${cursor ? `?cursor=${cursor}` : ''}`);
export const readCall = (cookie, id) => parsed(statisticsCallSchema, cookie, `/calls/${id}`);
export const today = () => new Date().toISOString().slice(0, 10);

// Сообщение с фоновой работой, как на сайте: извлечение фактов, учёт, сжатие.
export async function sendFully(cookie, body, ai, bindings = {}) {
  if (body.conversationId) await useModel(body.conversationId, ai);
  const ctx = createExecutionContext();
  const response = await requestWith(cookie, `${API}/messages`, jsonPost(body), {
    bindings: { ...env, AI: ai, MESSAGE_RATE_LIMITER: freeLimiter, ...bindings },
    ctx,
  });
  const answer = await response.json();
  await waitOnExecutionContext(ctx);
  if (response.status === 200) await compressionSettled(answer.conversationId);
  return { status: response.status, ...answer };
}

export const inStatistics = (task) =>
  runInDurableObject(env.STATISTICS.get(env.STATISTICS.idFromName('global')), task);
export const storedCalls = () =>
  inStatistics((_, state) => state.storage.sql.exec('SELECT * FROM calls').toArray());

// Строка вызова для проверки списков и границ.
export const callRow = (index, extra = {}) => ({
  id: index.toString(16).padStart(32, '0'),
  at: Date.now(),
  day: today(),
  requestId: `request-${index}`,
  kind: 'reply',
  model: '@cf/meta/llama-4-scout-17b-16e-instruct',
  outcome: 'ok',
  inputTokens: 100,
  outputTokens: 10,
  neurons: neurons(100, 10),
  durationMs: 900,
  sub: null,
  conversationId: null,
  ...extra,
});
export const record = (rows) => inStatistics((instance) => instance.record(rows));
