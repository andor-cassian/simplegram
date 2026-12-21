#!/usr/bin/env node
// Проверка промпта извлечения фактов на настоящей модели (docs/specs/pinned-facts.md, FR-106, NFR-35).
// Запускается вручную, в npm run check и CI не входит: тратит нейроны Workers AI (около 800 за прогон).
//
// Скрипт сам запускает локальный wrangler dev (хранилище — во временной папке, настоящая модель —
// через вход в Cloudflare), отправляет случаи из src/evals/fact-extraction.json — каждый новым
// разговором, — ждёт фонового извлечения после каждого ответа (facts.extracted или
// facts.extract_failed в журнале), читает факты из локальной базы SQLite разговора, удаляет
// разговор и останавливает сервер. Тексты фактов есть только в выводе скрипта, не в журнале.
//
// Запуск: node scripts/eval-facts.js [--port 8791] [--out результат.json]

import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { NEURONS_PER_MILLION } from '../src/workers/simplegram/public/scripts/admin/cost-estimate.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const argument = (name, fallback) => {
  const index = process.argv.indexOf(name);
  return index > 0 ? process.argv[index + 1] : fallback;
};
const port = Number(argument('--port', '8791'));
const out = argument('--out', null);
// Только локальный адрес (FM-050): рабочий чат скрипт не трогает.
const base = `http://127.0.0.1:${port}`;
const RATE_LIMIT_WAIT_MS = 15_000;
const EXTRACTION_WAIT_MS = 30_000;
const MODEL_RETRIES = 2;
const MODEL_RETRY_WAIT_MS = 10_000;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const EXTRACTION_EVENTS = new Set(['facts.extracted', 'facts.extract_failed']);

function startServer(logs) {
  const persist = mkdtempSync(join(tmpdir(), 'simplegram-eval-facts-'));
  const wrangler = join(root, 'node_modules', 'wrangler', 'bin', 'wrangler.js');
  const config = join(root, 'src', 'workers', 'simplegram', 'wrangler.toml');
  const args = [
    wrangler,
    'dev',
    '--config',
    config,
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
  return { server, persist };
}

async function waitReady() {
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

// Настройки проверки: подгрузка выключена, ответы короче — чтобы тратить меньше нейронов на ответы;
// бюджет фактов и промпт извлечения — по умолчанию.
const EVAL_VALUES = Object.freeze({ recallTokens: 0, replyMaxTokens: 150 });

async function evalSettings() {
  const state = await (await fetch(`${base}/api/v1/admin/settings`)).json();
  const response = await fetch(`${base}/api/v1/admin/settings`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      version: state.version,
      values: { ...state.values, ...EVAL_VALUES },
      prompts: state.prompts,
    }),
  });
  if (!response.ok) throw new Error(`Settings were not saved: ${response.status}`);
  return (await response.json()).values;
}

// Последняя ошибка вызова модели из журнала сервера: причина 503 (временный сбой или квота).
const lastModelError = () =>
  logs.findLast(({ event, outcome }) => event === 'model.call' && outcome !== 'ok');
// Ошибка 4006 Workers AI — суточная бесплатная квота нейронов исчерпана: дальше проверять нечего.
const isQuotaError = (entry) => /4006|daily free allocation/i.test(entry?.errorMessage ?? '');

class QuotaExceededError extends Error {}

// 503: квота — остановка; иначе ошибка с причиной из журнала, если повторы закончились.
function unavailableError(attempt) {
  const error = lastModelError();
  if (isQuotaError(error)) return new QuotaExceededError(error.errorMessage);
  if (attempt < MODEL_RETRIES) return null;
  return new Error(`Model unavailable: ${error?.outcome} ${error?.errorMessage ?? ''}`.trim());
}

async function send(text, conversationId) {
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
      const error = unavailableError(unavailable);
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

const extractionCount = (logs) => logs.filter(({ event }) => EXTRACTION_EVENTS.has(event)).length;

async function waitExtraction(logs, expected) {
  const deadline = Date.now() + EXTRACTION_WAIT_MS;
  while (extractionCount(logs) < expected) {
    if (Date.now() > deadline) throw new Error('Fact extraction did not finish in time');
    await sleep(250);
  }
}

// Базы SQLite объектов разговоров во временном хранилище wrangler dev; имя файла — хеш id объекта,
// поэтому разговор находится по тексту первой пары.
function sqliteFiles(directory) {
  return readdirSync(directory, { withFileTypes: true, recursive: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.sqlite'))
    .map((entry) => join(entry.parentPath, entry.name));
}

function readFacts(persist, firstMessage) {
  for (const file of sqliteFiles(persist)) {
    const db = new DatabaseSync(file, { readOnly: true });
    try {
      const hasPairs = db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'pairs'")
        .get();
      if (!hasPairs || !db.prepare('SELECT 1 FROM pairs WHERE text = ?').get(firstMessage))
        continue;
      return db.prepare('SELECT kind, text, outdated FROM facts ORDER BY id').all();
    } finally {
      db.close();
    }
  }
  return [];
}

const matches = (pattern, facts) => facts.some(({ text }) => new RegExp(pattern, 'i').test(text));

function checkCase(item, facts) {
  const active = facts.filter(({ outdated }) => !outdated);
  const stale = facts.filter(({ outdated }) => outdated);
  const found = (item.expect ?? []).map((pattern) => ({ pattern, ok: matches(pattern, active) }));
  const outdated = (item.outdated ?? []).map((pattern) => ({
    pattern,
    ok: matches(pattern, stale),
  }));
  const forbidden = (item.forbid ?? []).filter((pattern) => matches(pattern, facts));
  const extra = item.maxFacts !== undefined && active.length > item.maxFacts;
  const passed = [...found, ...outdated].every(({ ok }) => ok) && forbidden.length === 0 && !extra;
  return { id: item.id, passed, found, outdated, forbidden, extra, facts };
}

// Случай со сбоем модели не засчитывается и не входит в доли NFR-35; квота — остановка проверки.
async function runCase(item, logs, persist) {
  let conversationId;
  try {
    for (const text of item.messages) {
      const before = extractionCount(logs);
      conversationId = (await send(text, conversationId)).conversationId;
      await waitExtraction(logs, before + 1);
    }
    return checkCase(item, readFacts(persist, item.messages[0]));
  } catch (error) {
    if (error instanceof QuotaExceededError) throw error;
    const empty = { found: [], outdated: [], forbidden: [], extra: false, facts: [] };
    return { id: item.id, passed: false, error: error.message, ...empty };
  } finally {
    if (conversationId) {
      await fetch(`${base}/api/v1/conversations/${conversationId}`, { method: 'DELETE' });
    }
  }
}

function totals(allResults, logs) {
  const results = allResults.filter(({ error }) => !error);
  const expected = results.flatMap(({ found }) => found);
  const outdated = results.flatMap(({ outdated: items }) => items);
  const noFactCases = results.filter(
    ({ id }) => cases.find((item) => item.id === id).maxFacts === 0,
  );
  const events = logs.filter(
    ({ event }) => event === 'request.completed' || EXTRACTION_EVENTS.has(event),
  );
  const input = events.reduce((sum, entry) => sum + (entry.inputTokens ?? 0), 0);
  const output = events.reduce((sum, entry) => sum + (entry.outputTokens ?? 0), 0);
  const extraction = logs.filter(({ event }) => EXTRACTION_EVENTS.has(event));
  const extractionNeurons = extraction.reduce(
    (sum, entry) =>
      sum +
      ((entry.inputTokens ?? 0) * NEURONS_PER_MILLION.input +
        (entry.outputTokens ?? 0) * NEURONS_PER_MILLION.output) /
        1_000_000,
    0,
  );
  return {
    passedCases: results.filter(({ passed }) => passed).length,
    cases: allResults.length,
    errorCases: allResults.length - results.length,
    expectedFound: expected.filter(({ ok }) => ok).length,
    expected: expected.length,
    outdatedFound: outdated.filter(({ ok }) => ok).length,
    outdatedExpected: outdated.length,
    extraFactCases: noFactCases.filter(({ extra }) => extra).length,
    noFactCases: noFactCases.length,
    forbiddenFacts: results.reduce((sum, { forbidden }) => sum + forbidden.length, 0),
    failedExtractions: logs.filter(({ event }) => event === 'facts.extract_failed').length,
    neurons: Math.round(
      (input * NEURONS_PER_MILLION.input + output * NEURONS_PER_MILLION.output) / 1_000_000,
    ),
    extractionNeuronsPerMessage:
      extraction.length > 0 ? Math.round((extractionNeurons / extraction.length) * 10) / 10 : 0,
  };
}

const percent = (part, whole) => (whole > 0 ? Math.round((part / whole) * 100) : 0);

function report({ results, summary }) {
  for (const item of results) {
    console.log(`${item.error ? 'ERROR' : item.passed ? 'PASS' : 'FAIL'} ${item.id}`);
    if (item.error) console.log(`     ${item.error}`);
    for (const fact of item.facts) {
      console.log(`     ${fact.outdated ? '[outdated] ' : ''}${fact.kind}: ${fact.text}`);
    }
    const missing = [...item.found, ...item.outdated].filter(({ ok }) => !ok);
    if (missing.length > 0)
      console.log(`     missing: ${missing.map(({ pattern }) => pattern).join(', ')}`);
    if (item.forbidden.length > 0) console.log(`     forbidden: ${item.forbidden.join(', ')}`);
    if (item.extra) console.log('     extra facts');
  }
  const s = summary;
  console.log(`\nCases passed: ${s.passedCases} of ${s.cases}; model errors: ${s.errorCases}`);
  console.log(
    `Expected facts found: ${s.expectedFound} of ${s.expected} (${percent(s.expectedFound, s.expected)} %, NFR-35: at least 85 %)`,
  );
  console.log(`Outdated facts marked: ${s.outdatedFound} of ${s.outdatedExpected}`);
  console.log(
    `Cases with extra facts: ${s.extraFactCases} of ${s.noFactCases} (${percent(s.extraFactCases, s.noFactCases)} %, NFR-35: at most 10 %)`,
  );
  console.log(
    `Instructions in facts: ${s.forbiddenFacts} (NFR-35: 0); failed extractions: ${s.failedExtractions}`,
  );
  console.log(
    `Neurons: about ${s.neurons}; extraction per message: about ${s.extractionNeuronsPerMessage} (NFR-34: at most 40)`,
  );
}

const { cases } = JSON.parse(
  readFileSync(join(root, 'src', 'evals', 'fact-extraction.json'), 'utf8'),
);
// Случаи по очереди; при исчерпанной квоте — остановка с тем, что успели проверить.
async function runAll(persist) {
  const results = [];
  for (const [index, item] of cases.entries()) {
    process.stdout.write(`case ${index + 1}/${cases.length}\r`);
    try {
      results.push(await runCase(item, logs, persist));
    } catch (error) {
      if (!(error instanceof QuotaExceededError)) throw error;
      console.log(`\nStopped at case ${index + 1}: daily neuron quota exceeded (${error.message})`);
      break;
    }
  }
  return results;
}

const logs = [];
const { server, persist } = startServer(logs);
try {
  await waitReady();
  const values = await evalSettings();
  const results = await runAll(persist);
  const result = {
    date: new Date().toISOString(),
    values,
    summary: totals(results, logs),
    results,
  };
  report(result);
  if (out) writeFileSync(out, JSON.stringify(result, null, 2));
} finally {
  server.kill();
  await sleep(1000);
  rmSync(persist, { recursive: true, force: true });
}
