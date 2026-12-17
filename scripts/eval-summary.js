#!/usr/bin/env node
// Проверка качества сводки на настоящей модели (docs/specs/early-compression.md, FR-88, ADR-0010).
// Запускается вручную, в npm run check и CI не входит: тратит нейроны Workers AI (около 4 000).
//
// Скрипт сам запускает локальный wrangler dev (хранилище — во временной папке, настоящая модель —
// через вход в Cloudflare), выключает подгрузку из памяти, отправляет разговор из
// src/evals/summary-conversation.json, задаёт контрольные вопросы, читает журнал сервера
// (шаги памяти, причины сжатия, токены), удаляет разговор и останавливает сервер.
//
// Запуск: node scripts/eval-summary.js [--port 8790] [--out результат.json]

import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NEURONS_PER_MILLION } from '../src/workers/simplegram/public/scripts/admin/cost-estimate.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const argument = (name, fallback) => {
  const index = process.argv.indexOf(name);
  return index > 0 ? process.argv[index + 1] : fallback;
};
const port = Number(argument('--port', '8790'));
const out = argument('--out', null);
// Только локальный адрес (FM-050): рабочий чат скрипт не трогает.
const base = `http://127.0.0.1:${port}`;
const RATE_LIMIT_WAIT_MS = 15_000;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function startServer(logs) {
  const persist = mkdtempSync(join(tmpdir(), 'simplegram-eval-'));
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

// Настройки проверки: подгрузка выключена, чтобы ответ зависел только от сводки; бюджет меньше
// рабочего, чтобы фолдов было несколько даже при коротких ответах (первый прогон 2026-12-17 с
// настройками по умолчанию: 36 сообщений, заполнение 49 %, ни одного фолда). Порог — по умолчанию.
const EVAL_VALUES = Object.freeze({
  recallTokens: 0,
  promptBudgetTokens: 4000,
  windowMaxTokens: 1500,
  windowAfterFoldTokens: 800,
});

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

async function send(text, conversationId) {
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
    if (!response.ok)
      throw new Error(`Message failed: ${response.status} ${await response.text()}`);
    return response.json();
  }
}

function summarizeLogs(logs) {
  const completed = logs.filter(({ event }) => event === 'request.completed');
  const messages = completed.filter(({ memoryStep }) => memoryStep);
  const steps = messages.map(({ memoryStep, memoryTrigger, promptFillPercent }) => ({
    memoryStep,
    memoryTrigger,
    promptFillPercent,
  }));
  const input = messages.reduce((sum, entry) => sum + (entry.inputTokens ?? 0), 0);
  const output = messages.reduce((sum, entry) => sum + (entry.outputTokens ?? 0), 0);
  const neurons = Math.round(
    (input * NEURONS_PER_MILLION.input + output * NEURONS_PER_MILLION.output) / 1_000_000,
  );
  return { steps, folds: steps.filter(({ memoryStep }) => memoryStep !== 'reply').length, neurons };
}

async function run(conversation, logs) {
  const values = await evalSettings();
  let conversationId;
  for (const [index, text] of conversation.messages.entries()) {
    conversationId = (await send(text, conversationId)).conversationId;
    process.stdout.write(`message ${index + 1}/${conversation.messages.length}\r`);
  }
  const answers = [];
  for (const { question, expected } of conversation.controls) {
    const { reply } = await send(question, conversationId);
    answers.push({ question, expected, reply, passed: new RegExp(expected, 'i').test(reply) });
  }
  await fetch(`${base}/api/v1/conversations/${conversationId}`, { method: 'DELETE' });
  return { date: new Date().toISOString(), values, answers, ...summarizeLogs(logs) };
}

function report(result) {
  const passed = result.answers.filter(({ passed }) => passed).length;
  console.log(`\nFolds and compactions: ${result.folds}; neurons: about ${result.neurons}`);
  for (const { question, reply, passed: ok } of result.answers) {
    console.log(`${ok ? 'PASS' : 'FAIL'} ${question}\n     ${reply.replaceAll('\n', ' ')}`);
  }
  console.log(`Passed ${passed} of ${result.answers.length}`);
}

const conversation = JSON.parse(
  readFileSync(join(root, 'src', 'evals', 'summary-conversation.json'), 'utf8'),
);
const logs = [];
const { server, persist } = startServer(logs);
try {
  await waitReady();
  const result = await run(conversation, logs);
  report(result);
  if (out) writeFileSync(out, JSON.stringify(result, null, 2));
} finally {
  server.kill();
  await sleep(1000);
  rmSync(persist, { recursive: true, force: true });
}
