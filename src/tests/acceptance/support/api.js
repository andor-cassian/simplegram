// Общие помощники приёмочных тестов API (не тесты). Изменять только по явному запросу инженера (DEV-03).
//
// Workers AI подменяется заглушкой (TEST-05). Ограничение частоты — настоящая привязка
// MESSAGE_RATE_LIMITER, хранилище разговоров — настоящий Durable Object CONVERSATIONS
// из локального окружения Cloudflare. Воркер и Durable Object выполняются в одном
// изоляте с тестами, поэтому подмена времени и журнала действует и на них.

import { env } from 'cloudflare:workers';
import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { expect, vi } from 'vitest';
import { app } from '../../../workers/simplegram/index.js';
import { problemSchema } from '../../../contracts/generated/simplegram.js';

export const API = 'http://localhost/api/v1';
export const MODEL_ID = '@cf/meta/llama-4-scout-17b-16e-instruct';
export const MODEL_TIMEOUT_MS = 20_000;
export const DAY_MS = 24 * 60 * 60 * 1000;

let ipCounter = 0;
// У каждого запроса свой IP-адрес, чтобы счётчики ограничения частоты не пересекались.
export const nextIp = () => `203.0.${Math.floor(ipCounter / 250)}.${(ipCounter++ % 250) + 1}`;

export const modelAnswer = (reply) => ({
  response: { reply },
  usage: { prompt_tokens: 40, completion_tokens: 8 },
});
// Шаг агентного цикла с запросом search_history (этап 10, схема agent-step).
export const modelSearch = (query) => ({
  response: { action: 'search_history', query },
  usage: { prompt_tokens: 40, completion_tokens: 8 },
});
export const modelSummary = (summary) => ({
  response: { summary },
  usage: { prompt_tokens: 300, completion_tokens: 30 },
});

// Ответ вызова извлечения фактов (этап 9, схема pinned-facts): новые факты и номера устаревших.
export const modelFacts = (facts, outdated = []) => ({
  response: { facts, outdated },
  usage: { prompt_tokens: 200, completion_tokens: 20 },
});

// Вызов фолда или компактинга отличается схемой structured output: в ней поле summary.
export const isSummaryCall = (input) =>
  Boolean(input.response_format?.json_schema?.properties?.summary);
// Вызов извлечения фактов: в схеме поле outdated (этап 9).
export const isExtractCall = (input) =>
  Boolean(input.response_format?.json_schema?.properties?.outdated);
export const inputsOf = (ai) => ai.run.mock.calls.map(([, input]) => input);
// Части контекста этапа 9 — сообщения user с тегом в начале (FR-90, FR-91); тексты посетителя — остальные.
// Этап 10 (добавлено с разрешения инженера 2026-12-21): блока <recalled> нет, результаты
// search_history — сообщения user в теге <search_results>.
const CONTEXT_PREFIXES = ['<pinned_facts>', '<conversation_summary>', '<search_results>'];
export const isContextBlock = ({ role, content }) =>
  role === 'user' && CONTEXT_PREFIXES.some((tag) => content.startsWith(tag));
// Ответ-подтверждение модели после каждой части контекста (FR-90).
export const CONTEXT_ACK = 'Noted.';
export const userTexts = (input) =>
  input.messages
    .filter((message) => message.role === 'user' && !isContextBlock(message))
    .map(({ content }) => content);
// Ответы модели из окна, без подтверждений частей контекста.
export const windowAnswers = (input) =>
  input.messages.filter(({ role, content }) => role === 'assistant' && content !== CONTEXT_ACK);

// Заглушка этапа 2: ответы по очереди, последний повторяется.
export function fakeAi(...answers) {
  const queue = [...answers];
  return { run: vi.fn(async () => (queue.length > 1 ? queue.shift() : queue[0])) };
}

// Заглушка этапа 3: отдельные очереди для ответов и для сводок. Error в очереди — сбой вызова.
// Этап 9 (добавлено с разрешения инженера 2026-12-21): своя очередь для вызовов извлечения фактов,
// по умолчанию — фактов нет. Функция в очереди вызывается и может вернуть обещание (задержка).
export function scriptedAi({
  replies = [modelAnswer('ok')],
  summaries = [modelSummary('The visitor asked several questions.')],
  extractions = [modelFacts([])],
} = {}) {
  const queues = { reply: [...replies], summary: [...summaries], extract: [...extractions] };
  const next = (queue) => (queue.length > 1 ? queue.shift() : queue[0]);
  const queueFor = (input) => {
    if (isExtractCall(input)) return queues.extract;
    return isSummaryCall(input) ? queues.summary : queues.reply;
  };
  return {
    run: vi.fn(async (_model, input) => {
      const queued = next(queueFor(input));
      const answer = typeof queued === 'function' ? await queued() : queued;
      if (answer instanceof Error) throw answer;
      return answer;
    }),
  };
}

export function request(ai, body, { ip = nextIp(), headers = {}, ctx } = {}) {
  return app.request(
    `${API}/messages`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': ip, ...headers },
      body: JSON.stringify(body),
    },
    { ...env, AI: ai },
    ctx,
  );
}

export const post = (ai, text, ip) => request(ai, { text }, { ip });
export const history = (id) => app.request(`${API}/conversations/${id}/messages`, {}, env);
export const remove = (id) => app.request(`${API}/conversations/${id}`, { method: 'DELETE' }, env);

// Отправляет сообщения по одному в разговор (новый, если id нет) и возвращает его id.
export async function chat(ai, texts, conversationId) {
  let id = conversationId;
  for (const text of texts) {
    const response = await request(ai, id ? { text, conversationId: id } : { text });
    expect(response.status).toBe(200);
    id = (await response.json()).conversationId;
  }
  return id;
}

// Этап 9: сообщения с ExecutionContext — после каждого ответа воркер извлекает факты в фоне
// (FR-96); функция ждёт фоновую работу, прежде чем отправить следующее сообщение.
export async function chatWithFacts(ai, texts, conversationId) {
  let id = conversationId;
  for (const text of texts) {
    const ctx = createExecutionContext();
    const response = await request(ai, id ? { text, conversationId: id } : { text }, { ctx });
    expect(response.status).toBe(200);
    id = (await response.json()).conversationId;
    await waitOnExecutionContext(ctx);
  }
  return id;
}

export const numbered = (from, to) =>
  Array.from(
    { length: to - from + 1 },
    (_, index) => `question ${String(from + index).padStart(2, '0')}`,
  );

export async function expectProblem(response, status, code) {
  expect(response.status).toBe(status);
  expect(response.headers.get('Content-Type')).toBe('application/problem+json');
  const problem = problemSchema.parse(await response.json());
  expect(problem.code).toBe(code);
  return problem;
}
