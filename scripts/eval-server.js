// Локальный wrangler dev с настоящей моделью для ручных проверок на модели (eval-*.js).
// Хранилище — во временной папке, адрес — только 127.0.0.1 (FM-050): рабочий чат не трогается.
// События журнала сервера (JSON-строки) собираются в logs.
//
// shortcut: eval-facts.js и eval-summary.js пока держат свои копии запуска сервера и отправки
// сообщений; перевести их на этот модуль при следующем изменении этих скриптов.

import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NEURONS_PER_MILLION } from '../src/workers/simplegram/public/scripts/admin/cost-estimate.js';

export const root = join(dirname(fileURLToPath(import.meta.url)), '..');
export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
export const argument = (name, fallback) => {
  const index = process.argv.indexOf(name);
  return index > 0 ? process.argv[index + 1] : fallback;
};
export const neuronsOf = (input, output) =>
  (input * NEURONS_PER_MILLION.input + output * NEURONS_PER_MILLION.output) / 1_000_000;

const RATE_LIMIT_WAIT_MS = 15_000;
const MODEL_RETRIES = 2;
const MODEL_RETRY_WAIT_MS = 10_000;

// Суточная бесплатная квота нейронов исчерпана: дальше проверять нечего.
export class QuotaExceededError extends Error {}
const isQuotaError = (entry) => /4006|daily free allocation/i.test(entry?.errorMessage ?? '');

function spawnServer(port, persist, logs) {
  const args = [
    join(root, 'node_modules', 'wrangler', 'bin', 'wrangler.js'),
    'dev',
    '--config',
    join(root, 'src', 'workers', 'simplegram', 'wrangler.toml'),
    '--port',
    String(port),
    '--persist-to',
    persist,
  ];
  const server = spawn(process.execPath, args, { cwd: root });
  const collect = (chunk) => {
    for (const line of String(chunk).split('\n')) {
      if (!line.startsWith('{')) continue;
      try {
        logs.push(JSON.parse(line));
      } catch {
        // Строка wrangler, похожая на JSON, — не событие журнала.
      }
    }
  };
  server.stdout.on('data', collect);
  server.stderr.on('data', collect);
  return server;
}

async function waitReady(base) {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    try {
      if ((await fetch(base)).ok) return;
    } catch {
      // Сервер ещё запускается.
    }
    await sleep(1000);
  }
  throw new Error(`wrangler dev did not start on ${base}`);
}

// Параметры поверх текущих; возвращает сохранённые значения.
async function saveSettings(base, values) {
  const state = await (await fetch(`${base}/api/v1/admin/settings`)).json();
  const response = await fetch(`${base}/api/v1/admin/settings`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      version: state.version,
      values: { ...state.values, ...values },
      prompts: state.prompts,
    }),
  });
  if (!response.ok) throw new Error(`Settings were not saved: ${response.status}`);
  return (await response.json()).values;
}

// 503: квота — остановка; иначе ошибка с причиной из журнала, когда повторы закончились.
function unavailableError(logs, attempt) {
  const error = logs.findLast(({ event, outcome }) => event === 'model.call' && outcome !== 'ok');
  if (isQuotaError(error)) return new QuotaExceededError(error.errorMessage);
  if (attempt < MODEL_RETRIES) return null;
  return new Error(`Model unavailable: ${error?.outcome} ${error?.errorMessage ?? ''}`.trim());
}

async function send(base, logs, text, conversationId) {
  let unavailable = 0;
  for (;;) {
    const response = await fetch(`${base}/api/v1/messages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(conversationId ? { text, conversationId } : { text }),
    });
    if (response.status === 429) {
      await sleep(RATE_LIMIT_WAIT_MS);
      continue;
    }
    if (response.status === 503) {
      const error = unavailableError(logs, unavailable);
      if (error) throw error;
      unavailable += 1;
      await sleep(MODEL_RETRY_WAIT_MS);
      continue;
    }
    if (!response.ok)
      throw new Error(`Message failed: ${response.status} ${await response.text()}`);
    return response.json();
  }
}

export function startEvalServer(port, name) {
  const base = `http://127.0.0.1:${port}`;
  const logs = [];
  const persist = mkdtempSync(join(tmpdir(), `simplegram-${name}-`));
  const server = spawnServer(port, persist, logs);
  return {
    logs,
    ready: () => waitReady(base),
    saveSettings: (values) => saveSettings(base, values),
    send: (text, conversationId) => send(base, logs, text, conversationId),
    remove: (id) => fetch(`${base}/api/v1/conversations/${id}`, { method: 'DELETE' }),
    async stop() {
      server.kill();
      await sleep(1000);
      rmSync(persist, { recursive: true, force: true });
    },
  };
}
