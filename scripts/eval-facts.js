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
// Запуск: node scripts/eval-facts.js [--port 8791] [--out результат.json] [--cases шаблон id]
// Например, --cases "repeated|moved" — только эти случаи.

import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  QuotaExceededError,
  argument,
  neuronsOf,
  root,
  sleep,
  startEvalServer,
} from './eval-server.js';

const port = Number(argument('--port', '8791'));
const out = argument('--out', null);
const onlyCases = new RegExp(argument('--cases', ''));
const EXTRACTION_WAIT_MS = 30_000;
const EXTRACTION_EVENTS = new Set(['facts.extracted', 'facts.extract_failed']);

// Настройки проверки: подгрузка выключена, ответы короче — чтобы тратить меньше нейронов на ответы;
// бюджет фактов и промпт извлечения — по умолчанию.
const EVAL_VALUES = Object.freeze({ recallTokens: 0, replyMaxTokens: 150 });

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
async function runCase(item) {
  const { logs, persist } = server;
  let conversationId;
  try {
    for (const text of item.messages) {
      const before = extractionCount(logs);
      conversationId = (await server.send(text, conversationId)).conversationId;
      await waitExtraction(logs, before + 1);
    }
    return checkCase(item, readFacts(persist, item.messages[0]));
  } catch (error) {
    if (error instanceof QuotaExceededError) throw error;
    const empty = { found: [], outdated: [], forbidden: [], extra: false, facts: [] };
    return { id: item.id, passed: false, error: error.message, ...empty };
  } finally {
    if (conversationId) await server.remove(conversationId);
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
    (sum, entry) => sum + neuronsOf(entry.inputTokens ?? 0, entry.outputTokens ?? 0),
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
    neurons: Math.round(neuronsOf(input, output)),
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

const dataset = JSON.parse(
  readFileSync(join(root, 'src', 'evals', 'fact-extraction.json'), 'utf8'),
);
const cases = dataset.cases.filter(({ id }) => onlyCases.test(id));
if (cases.length === 0) throw new Error('No cases match --cases');
const server = startEvalServer(port, 'eval-facts');

// Случаи по очереди; при исчерпанной квоте — остановка с тем, что успели проверить.
async function runAll() {
  const results = [];
  for (const [index, item] of cases.entries()) {
    process.stdout.write(`case ${index + 1}/${cases.length}\r`);
    try {
      results.push(await runCase(item));
    } catch (error) {
      if (!(error instanceof QuotaExceededError)) throw error;
      console.log(`\nStopped at case ${index + 1}: daily neuron quota exceeded (${error.message})`);
      break;
    }
  }
  return results;
}

try {
  await server.ready();
  const values = await server.saveSettings(EVAL_VALUES);
  const results = await runAll();
  const result = {
    date: new Date().toISOString(),
    values,
    summary: totals(results, server.logs),
    results,
  };
  report(result);
  if (out) writeFileSync(out, JSON.stringify(result, null, 2));
} finally {
  await server.stop();
}
