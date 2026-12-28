// Локальный wrangler dev с настоящей моделью для ручных проверок на модели (eval-*.js).
// Хранилище — во временной папке, адрес — только 127.0.0.1 (FM-050): рабочий чат не трогается.
// События журнала сервера (JSON-строки) собираются в logs.

import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { localLoginArgs, signInLocally, startFakeGoogle } from './fake-google.js';
import { PRICE as LLAMA_PRICE } from '../src/workers/simplegram/features/web-chat/adapters/models/llama-4-scout/price.js';

export const root = join(dirname(fileURLToPath(import.meta.url)), '..');
export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
export const argument = (name, fallback) => {
  const index = process.argv.indexOf(name);
  return index > 0 ? process.argv[index + 1] : fallback;
};
// price — цена модели; без неё — цена Llama 4 Scout.
export const neuronsOf = (input, output, price = LLAMA_PRICE) =>
  (input * price.input + output * price.output) / 1_000_000;

const RATE_LIMIT_WAIT_MS = 15_000;
const MODEL_RETRIES = 2;
const MODEL_RETRY_WAIT_MS = 10_000;

// Суточная бесплатная квота нейронов исчерпана: дальше проверять нечего.
export class QuotaExceededError extends Error {}
const isQuotaError = (entry) => /4006|daily free allocation/i.test(entry?.errorMessage ?? '');

// Событие журнала из строки вывода. Ошибки wrangler печатает с цветом и приставкой «[ERROR]»,
// поэтому JSON ищется внутри строки: иначе причина 503 (тайм-аут, квота) терялась бы.
export function parseLogLine(line) {
  const start = line.indexOf('{"level"');
  const end = line.lastIndexOf('}');
  if (start < 0 || end < start) return null;
  try {
    return JSON.parse(line.slice(start, end + 1));
  } catch {
    // Строка wrangler, похожая на JSON, — не событие журнала.
    return null;
  }
}

// Вывод приходит кусками: неполная последняя строка ждёт следующего куска.
function lineCollector(logs) {
  let rest = '';
  return (chunk) => {
    const lines = (rest + chunk).split('\n');
    rest = lines.pop();
    logs.push(...lines.map(parseLogLine).filter(Boolean));
  };
}

// Подставной Google стоит рядом с сервером: настройки и сообщения доступны только после входа.
const googlePortOf = (port) => port + 1000;

// Копия настроек воркера, где документы читаются из настоящей базы и настоящего индекса. Загружать и
// удалять документы на таком сервере нельзя: изменится база сайта.
function configWithDocuments(dir) {
  const worker = join(root, 'src', 'workers', 'simplegram');
  const absolute = (path) => join(worker, path).replaceAll('\\', '/');
  const config = readFileSync(join(worker, 'wrangler.toml'), 'utf8')
    .replace('main = "index.js"', `main = "${absolute('index.js')}"`)
    .replace('directory = "./public"', `directory = "${absolute('public')}"`)
    .replace(/^binding = "DOCUMENT(S|_VECTORS)"$/gm, '$&\nremote = true');
  const path = join(dir, 'wrangler.toml');
  writeFileSync(path, config);
  return path;
}

function spawnServer(port, persist, logs, hasDocuments) {
  const args = [
    join(root, 'node_modules', 'wrangler', 'bin', 'wrangler.js'),
    'dev',
    '--config',
    hasDocuments
      ? configWithDocuments(persist)
      : join(root, 'src', 'workers', 'simplegram', 'wrangler.toml'),
    '--port',
    String(port),
    '--persist-to',
    persist,
    ...localLoginArgs(googlePortOf(port)),
  ];
  // Свой реестр: иначе в журнал попадают события других wrangler dev, запущенных рядом.
  const env = { ...process.env, WRANGLER_REGISTRY_PATH: join(persist, 'registry') };
  const server = spawn(process.execPath, args, { cwd: root, env });
  server.stdout.setEncoding('utf8').on('data', lineCollector(logs));
  server.stderr.setEncoding('utf8').on('data', lineCollector(logs));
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

// Параметры поверх текущих для всех моделей; model — какую модель включить (ADR-0015). Настройки
// моделей получают те же значения: сравнение идёт при одинаковых лимитах. Возвращает сохранённое.
async function saveSettings({ base, headers }, values, model) {
  const state = await (await fetch(`${base}/api/v1/admin/settings`, { headers })).json();
  const response = await fetch(`${base}/api/v1/admin/settings`, {
    method: 'PUT',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      version: state.version,
      values: { ...state.values, ...values },
      prompts: state.prompts,
      ...(model && { activeModel: model, models: withValues(state.models, values) }),
    }),
  });
  if (!response.ok) throw new Error(`Settings were not saved: ${response.status}`);
  return (await response.json()).values;
}

const withValues = (models, values) =>
  Object.fromEntries(
    Object.entries(models).map(([id, own]) => {
      const known = Object.entries(values).filter(([name]) => name in own.values);
      return [id, { ...own, values: { ...own.values, ...Object.fromEntries(known) } }];
    }),
  );

// 503: квота — остановка; иначе ошибка с причиной из журнала, когда повторы закончились.
function unavailableError(logs, attempt) {
  const error = logs.findLast(({ event, outcome }) => event === 'model.call' && outcome !== 'ok');
  if (isQuotaError(error)) return new QuotaExceededError(error.errorMessage);
  if (attempt < MODEL_RETRIES) return null;
  return new Error(`Model unavailable: ${error?.outcome} ${error?.errorMessage ?? ''}`.trim());
}

async function send({ base, headers, logs }, text, conversationId) {
  let unavailable = 0;
  for (;;) {
    const response = await fetch(`${base}/api/v1/messages`, {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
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

// documents: true — поиск идёт по документам сайта, только чтение.
export function startEvalServer(port, name, { documents = false } = {}) {
  const base = `http://127.0.0.1:${port}`;
  const logs = [];
  const persist = mkdtempSync(join(tmpdir(), `simplegram-${name}-`));
  const google = startFakeGoogle(googlePortOf(port));
  const server = spawnServer(port, persist, logs, documents);
  const headers = {};
  const session = { base, headers, logs };
  return {
    logs,
    persist,
    // Админ: дневной лимит сообщений на него не действует (FR-189).
    async ready() {
      await waitReady(base);
      headers.Cookie = await signInLocally(base, 'admin');
    },
    saveSettings: (values, model) => saveSettings(session, values, model),
    send: (text, conversationId) => send(session, text, conversationId),
    read: async (path) => (await fetch(`${base}/api/v1${path}`, { headers })).json(),
    remove: (id) => fetch(`${base}/api/v1/conversations/${id}`, { method: 'DELETE', headers }),
    async stop() {
      server.kill();
      google.close();
      await sleep(1000);
      rmSync(persist, { recursive: true, force: true });
    },
  };
}
