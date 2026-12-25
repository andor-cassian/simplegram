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

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { argument, neuronsOf, root, startEvalServer } from './eval-server.js';

const port = Number(argument('--port', '8790'));
const out = argument('--out', null);

// Настройки проверки: подгрузка выключена, чтобы ответ зависел только от сводки; бюджет меньше
// рабочего, чтобы фолдов было несколько даже при коротких ответах (первый прогон 2026-12-17 с
// настройками по умолчанию: 36 сообщений, заполнение 49 %, ни одного фолда). Порог — по умолчанию.
const EVAL_VALUES = Object.freeze({
  recallTokens: 0,
  // Блок фактов (этап 9) выключен: иначе деталь ответа могла бы прийти из него, а не из сводки.
  pinnedFactsTokens: 0,
  promptBudgetTokens: 4000,
  windowMaxTokens: 1500,
  windowAfterFoldTokens: 800,
});

const compressions = (logs, event) => logs.filter((entry) => entry.event === event).length;

// Сжатие идёт в фоне после ответа (ADR-0013): следующее сообщение ждёт его конца, чтобы ответ
// зависел от сводки, а не от ещё не свёрнутого окна.
async function compressionFinished(logs) {
  const planned = logs.filter(
    ({ event, memoryStep }) =>
      event === 'request.completed' && memoryStep && memoryStep !== 'reply',
  ).length;
  const deadline = Date.now() + 250_000;
  while (
    compressions(logs, 'memory.compressed') + compressions(logs, 'memory.compress_failed') <
    planned
  ) {
    if (Date.now() > deadline) throw new Error('Compression did not finish');
    await new Promise((resolve) => setTimeout(resolve, 500));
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
  const neurons = Math.round(neuronsOf(input, output));
  return { steps, folds: compressions(logs, 'memory.compressed'), neurons };
}

async function run(conversation, server) {
  const values = await server.saveSettings(EVAL_VALUES);
  let conversationId;
  for (const [index, text] of conversation.messages.entries()) {
    conversationId = (await server.send(text, conversationId)).conversationId;
    await compressionFinished(server.logs);
    process.stdout.write(`message ${index + 1}/${conversation.messages.length}\r`);
  }
  const answers = [];
  for (const { question, expected } of conversation.controls) {
    const { reply } = await server.send(question, conversationId);
    answers.push({ question, expected, reply, passed: new RegExp(expected, 'i').test(reply) });
  }
  await server.remove(conversationId);
  return { date: new Date().toISOString(), values, answers, ...summarizeLogs(server.logs) };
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
const server = startEvalServer(port, 'eval-summary');
try {
  await server.ready();
  const result = await run(conversation, server);
  report(result);
  if (out) writeFileSync(out, JSON.stringify(result, null, 2));
} finally {
  await server.stop();
}
