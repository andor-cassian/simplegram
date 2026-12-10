// Общие помощники приёмочных тестов API (не тесты). Изменять только по явному запросу инженера (DEV-03).
//
// Workers AI подменяется заглушкой (TEST-05). Ограничение частоты — настоящая привязка
// MESSAGE_RATE_LIMITER, хранилище разговоров — настоящий Durable Object CONVERSATIONS
// из локального окружения Cloudflare. Воркер и Durable Object выполняются в одном
// изоляте с тестами, поэтому подмена времени и журнала действует и на них.

import { env } from 'cloudflare:workers';
import { expect, vi } from 'vitest';
import { app } from '../../../workers/simplegram/index.js';
import { problemSchema } from '../../../contracts/generated/simplegram.js';

export const API = 'http://localhost/api/v1';
export const MODEL_ID = '@cf/meta/llama-4-scout-17b-16e-instruct';
export const MODEL_TIMEOUT_MS = 20_000;
export const PROMPT_BUDGET_CHARS = 12_000;
export const DAY_MS = 24 * 60 * 60 * 1000;

let ipCounter = 0;
// У каждого запроса свой IP-адрес, чтобы счётчики ограничения частоты не пересекались.
export const nextIp = () => `203.0.${Math.floor(ipCounter / 250)}.${(ipCounter++ % 250) + 1}`;

export const modelAnswer = (reply) => ({
  response: { reply },
  usage: { prompt_tokens: 40, completion_tokens: 8 },
});
export const modelSummary = (summary) => ({
  response: { summary },
  usage: { prompt_tokens: 300, completion_tokens: 30 },
});

// Вызов фолда или компактинга отличается схемой structured output: в ней поле summary.
export const isSummaryCall = (input) =>
  Boolean(input.response_format?.json_schema?.properties?.summary);
export const inputsOf = (ai) => ai.run.mock.calls.map(([, input]) => input);
export const promptLength = (input) =>
  input.messages.reduce((total, { content }) => total + content.length, 0);
export const userTexts = (input) =>
  input.messages.filter(({ role }) => role === 'user').map(({ content }) => content);

// Заглушка этапа 2: ответы по очереди, последний повторяется.
export function fakeAi(...answers) {
  const queue = [...answers];
  return { run: vi.fn(async () => (queue.length > 1 ? queue.shift() : queue[0])) };
}

// Заглушка этапа 3: отдельные очереди для ответов и для сводок. Error в очереди — сбой вызова.
export function scriptedAi({
  replies = [modelAnswer('ok')],
  summaries = [modelSummary('The visitor asked several questions.')],
} = {}) {
  const queues = { reply: [...replies], summary: [...summaries] };
  const next = (queue) => (queue.length > 1 ? queue.shift() : queue[0]);
  return {
    run: vi.fn(async (_model, input) => {
      const answer = next(isSummaryCall(input) ? queues.summary : queues.reply);
      if (answer instanceof Error) throw answer;
      return answer;
    }),
  };
}

export function request(ai, body, { ip = nextIp(), headers = {} } = {}) {
  return app.request(
    `${API}/messages`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': ip, ...headers },
      body: JSON.stringify(body),
    },
    { ...env, AI: ai },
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
