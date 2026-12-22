#!/usr/bin/env node
// Проверка агентного цикла search_history на настоящей модели (docs/specs/agent-loop.md, FR-125,
// NFR-38, NFR-40). Запускается вручную, в npm run check и CI не входит: тратит нейроны Workers AI
// (около 3 000 за прогон, в основном ответы и извлечение фактов при подготовке разговоров).
//
// Скрипт запускает локальный wrangler dev, отправляет разговоры из src/evals/history-search.json:
// сначала сообщения setup, затем вопросы по одному. По каждому вопросу берёт из журнала
// request.completed (agentSteps, toolCalls) и сверяет ответ с шаблоном expect. Разговоры удаляются.
//
// Запуск: node scripts/eval-agent.js [--port 8792] [--out результат.json]

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  QuotaExceededError,
  argument,
  neuronsOf,
  root,
  sleep,
  startEvalServer,
} from './eval-server.js';

const port = Number(argument('--port', '8792'));
const out = argument('--out', null);
const COMPLETED_WAIT_MS = 10_000;

// Малое окно, чтобы ранние сообщения уходили из него за несколько сообщений; короткие ответы —
// меньше нейронов. Блок фактов выключен: иначе деталь стоит в промпте и искать её не нужно.
// Сводка (150 токенов) может сохранить часть деталей — это учитывается в отчёте.
const EVAL_VALUES = Object.freeze({
  windowMaxTokens: 500,
  windowAfterFoldTokens: 200,
  summaryLengthTokens: 150,
  replyMaxTokens: 100,
  pinnedFactsTokens: 0,
  recallTokens: 500,
  historySearches: 2,
});

const { conversations } = JSON.parse(
  readFileSync(join(root, 'src', 'evals', 'history-search.json'), 'utf8'),
);
const server = startEvalServer(port, 'eval-agent');
const completedCount = () =>
  server.logs.filter(({ event }) => event === 'request.completed').length;

// Сообщение и его событие request.completed (строка журнала может прийти чуть позже ответа).
async function ask(text, conversationId) {
  const before = completedCount();
  const body = await server.send(text, conversationId);
  const deadline = Date.now() + COMPLETED_WAIT_MS;
  while (completedCount() <= before) {
    if (Date.now() > deadline) throw new Error('request.completed did not arrive');
    await sleep(100);
  }
  const completed = server.logs.filter(({ event }) => event === 'request.completed').at(-1);
  return { body, completed };
}

function checkQuestion(question, { body, completed }) {
  const searched = (completed.toolCalls ?? 0) > 0;
  const correct = question.expect ? new RegExp(question.expect, 'i').test(body.reply) : true;
  const wantSearch = question.kind === 'early';
  return {
    id: question.id,
    kind: question.kind,
    searched,
    correct,
    passed: correct && searched === wantSearch,
    agentSteps: completed.agentSteps,
    toolHits: completed.toolHits,
    stepsExhausted: completed.stepsExhausted,
    durationMs: completed.durationMs,
    reply: body.reply,
  };
}

async function runConversation(conversation, results) {
  let conversationId;
  try {
    for (const text of conversation.setup) {
      conversationId = (await ask(text, conversationId)).body.conversationId;
    }
    for (const question of conversation.questions) {
      process.stdout.write(`${question.id}                    \r`);
      const answer = await ask(question.text, conversationId);
      conversationId = answer.body.conversationId;
      results.push(checkQuestion(question, answer));
    }
  } finally {
    if (conversationId) await server.remove(conversationId);
  }
}

const share = (items, test) =>
  items.length > 0 ? Math.round((items.filter(test).length / items.length) * 100) : 0;
const p95 = (values) => {
  const sorted = values.filter((value) => value !== undefined).sort((a, b) => a - b);
  return sorted.length > 0 ? sorted[Math.ceil(sorted.length * 0.95) - 1] : null;
};

function totals(results) {
  const early = results.filter(({ kind }) => kind === 'early');
  const ordinary = results.filter(({ kind }) => kind !== 'early');
  const calls = server.logs.filter(({ event }) => event === 'model.call');
  const steps = results.map(({ agentSteps }) => agentSteps ?? 1);
  return {
    cases: results.length,
    passed: results.filter(({ passed }) => passed).length,
    earlySearchPercent: share(early, ({ searched }) => searched),
    earlyCorrectPercent: share(early, ({ correct }) => correct),
    ordinarySearchPercent: share(ordinary, ({ searched }) => searched),
    ordinaryCorrectPercent: share(ordinary, ({ correct }) => correct),
    meanAgentSteps: Math.round((steps.reduce((a, b) => a + b, 0) / steps.length) * 100) / 100,
    stepsExhausted: results.filter(({ stepsExhausted }) => stepsExhausted).length,
    p95WithSearchMs: p95(results.filter((r) => r.searched).map((r) => r.durationMs)),
    p95WithoutSearchMs: p95(results.filter((r) => !r.searched).map((r) => r.durationMs)),
    neurons: Math.round(
      calls.reduce((sum, c) => sum + neuronsOf(c.inputTokens ?? 0, c.outputTokens ?? 0), 0),
    ),
  };
}

function report(results, s) {
  for (const r of results) {
    const mark = r.passed ? 'PASS' : 'FAIL';
    console.log(`${mark} ${r.id} [${r.kind}] search=${r.searched} correct=${r.correct}`);
    console.log(`     ${r.reply.replace(/\s+/g, ' ').slice(0, 160)}`);
  }
  console.log(`\nCases passed: ${s.passed} of ${s.cases}`);
  console.log(
    `Early questions: search ${s.earlySearchPercent} % (NFR-38: at least 80 %), correct ${s.earlyCorrectPercent} % (at least 70 %)`,
  );
  console.log(
    `Ordinary questions: search ${s.ordinarySearchPercent} % (NFR-38: at most 10 %), correct ${s.ordinaryCorrectPercent} %`,
  );
  console.log(
    `Reply calls per question: ${s.meanAgentSteps} (NFR-40: at most 1.4); steps exhausted: ${s.stepsExhausted}`,
  );
  console.log(
    `p95: with search ${s.p95WithSearchMs} ms, without ${s.p95WithoutSearchMs} ms; neurons: about ${s.neurons}`,
  );
}

try {
  await server.ready();
  const values = await server.saveSettings(EVAL_VALUES);
  const results = [];
  try {
    for (const conversation of conversations) await runConversation(conversation, results);
  } catch (error) {
    if (!(error instanceof QuotaExceededError)) throw error;
    console.log(`\nStopped: daily neuron quota exceeded (${error.message})`);
  }
  const summary = totals(results);
  report(results, summary);
  if (out) {
    const result = { date: new Date().toISOString(), values, summary, results };
    writeFileSync(out, JSON.stringify(result, null, 2));
  }
} finally {
  await server.stop();
}
