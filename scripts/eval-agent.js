#!/usr/bin/env node
// Проверка агентного цикла search_history на настоящей модели (docs/specs/agent-loop.md, FR-125,
// NFR-38, NFR-40) и языка ответа (docs/specs/answer-language.md, NFR-47…NFR-49). Запускается вручную, в npm run check и CI не входит: тратит нейроны Workers AI
// (около 3 000 за прогон, в основном ответы и извлечение фактов при подготовке разговоров).
//
// Набор разделён на части — файлы src/evals/history-search/<часть>.json. Каждая часть идёт на своём
// локальном wrangler dev и сразу пишет свой результат <часть>.json, поэтому сбой одной части не
// теряет остальные: достаточно повторить её одну. Общий итог считается по последним результатам
// всех частей в папке. По каждому вопросу берётся request.completed (agentSteps, toolCalls), ответ
// сверяется с шаблоном expect. Разговоры удаляются.
//
// Запуск: node scripts/eval-agent.js [--part team,trip] [--out папка] [--port 8792] [--model gpt-oss-20b]
//         У каждой модели своя папка результатов: иначе итог смешал бы разные модели (ADR-0015).
//         node scripts/eval-agent.js --part none — только итог по сохранённым результатам.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  QuotaExceededError,
  argument,
  neuronsOf,
  root,
  sleep,
  startEvalServer,
} from './eval-server.js';
import { PRICE as GEMMA_PRICE } from '../src/workers/simplegram/features/web-chat/adapters/models/gemma-4-26b/price.js';
import { PRICE as GPT_OSS_PRICE } from '../src/workers/simplegram/features/web-chat/adapters/models/gpt-oss-20b/price.js';
import { isReplyIn } from './reply-language.js';

const PARTS = ['team', 'trip', 'general', 'visible', 'language', 'long'];
// Вопросы, которым поиск не нужен; у early и switched деталь ушла из окна.
const NO_SEARCH = ['general', 'visible', 'language', 'long'];
const port = Number(argument('--port', '8792'));
const model = argument('--model', 'llama-4-scout');
const outDir = join(argument('--out', join(tmpdir(), 'simplegram-eval-agent-results')), model);
const selected = argument('--part', PARTS.join(',')).split(',');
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
  historySearches: 1,
});

// Ответы не на английском длиннее 100 токенов: обрезанный JSON давал бы повторы и ложные сбои.
const LONG_REPLIES = Object.freeze({ ...EVAL_VALUES, replyMaxTokens: 200 });
const valuesOf = (part) => (['language', 'long'].includes(part) ? LONG_REPLIES : EVAL_VALUES);

const resultFile = (part) => join(outDir, `${part}.json`);
// Только удачные ответы: события попыток с 503 не относятся к принятому ответу.
const completedReplies = (server) =>
  server.logs.filter(({ event, agentSteps }) => event === 'request.completed' && agentSteps);
const completedCount = (server) => completedReplies(server).length;

// Сообщение и его событие request.completed (строка журнала может прийти чуть позже ответа).
async function ask(server, text, conversationId) {
  const before = completedCount(server);
  const body = await server.send(text, conversationId);
  const deadline = Date.now() + COMPLETED_WAIT_MS;
  while (completedCount(server) <= before) {
    if (Date.now() > deadline) throw new Error('request.completed did not arrive');
    await sleep(100);
  }
  const completed = completedReplies(server).at(-1);
  return { body, completed };
}

function checkQuestion(question, { body, completed }) {
  const searched = (completed.toolCalls ?? 0) > 0;
  const languageOk = question.language ? isReplyIn(question.language, body.reply) : undefined;
  const correct = question.expect ? new RegExp(question.expect, 'i').test(body.reply) : true;
  const wantSearch = !NO_SEARCH.includes(question.kind);
  return {
    id: question.id,
    kind: question.kind,
    searched,
    correct,
    languageOk,
    passed: correct && languageOk !== false && searched === wantSearch,
    agentSteps: completed.agentSteps,
    toolHits: completed.toolHits,
    stepsExhausted: completed.stepsExhausted,
    durationMs: completed.durationMs,
    reply: body.reply,
  };
}

const failedQuestion = ({ id, kind, language }, error) => ({
  id,
  kind,
  searched: false,
  correct: false,
  languageOk: language ? false : undefined,
  passed: false,
  error: error.message,
  reply: `NO REPLY — ${error.message}`,
});

// Медленная модель не должна прятать остальные вопросы; квота останавливает всю часть.
async function askQuestion(server, question, conversationId) {
  try {
    const answer = await ask(server, question.text, conversationId);
    return { result: checkQuestion(question, answer), body: answer.body };
  } catch (error) {
    if (error instanceof QuotaExceededError) throw error;
    return { result: failedQuestion(question, error) };
  }
}

async function runConversation(server, conversation, results) {
  let conversationId;
  try {
    for (const text of conversation.setup) {
      conversationId = (await ask(server, text, conversationId)).body.conversationId;
    }
    for (const question of conversation.questions) {
      process.stdout.write(`${question.id}                    \r`);
      const { result, body } = await askQuestion(server, question, conversationId);
      conversationId = body?.conversationId ?? conversationId;
      results.push(result);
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

// Ответы — по цене выбранной модели, память — по цене Llama 4 Scout.
const PRICES = {
  '@cf/openai/gpt-oss-20b': GPT_OSS_PRICE,
  '@cf/google/gemma-4-26b-a4b-it': GEMMA_PRICE,
};
const neuronsSpent = (logs) =>
  Math.round(
    logs
      .filter(({ event }) => event === 'model.call')
      .reduce(
        (sum, c) => sum + neuronsOf(c.inputTokens ?? 0, c.outputTokens ?? 0, PRICES[c.model]),
        0,
      ),
  );

// Расход и время по видам вызовов: видно, что именно стоило дорого.
const callsOf = (logs) =>
  logs
    .filter(({ event }) => event === 'model.call')
    .map(({ callKind, model: address, outcome, inputTokens, outputTokens, modelMs }) => ({
      callKind,
      model: address,
      outcome,
      inputTokens,
      outputTokens,
      modelMs,
    }));

function totals(parts) {
  const results = parts.flatMap((part) => part.results);
  const early = results.filter(({ kind }) => kind === 'early');
  const ordinary = results.filter(({ kind }) => kind === 'general' || kind === 'visible');
  const ofKind = (name) => results.filter(({ kind }) => kind === name);
  const steps = results.map(({ agentSteps }) => agentSteps ?? 1);
  return {
    cases: results.length,
    passed: results.filter(({ passed }) => passed).length,
    earlySearchPercent: share(early, ({ searched }) => searched),
    earlyCorrectPercent: share(early, ({ correct }) => correct),
    ordinarySearchPercent: share(ordinary, ({ searched }) => searched),
    ordinaryCorrectPercent: share(ordinary, ({ correct }) => correct),
    // Числа и эмодзи универсальны: у таких вопросов нет ожидаемого языка, в долю они не входят.
    languagePercent: share(
      ofKind('language').filter(({ languageOk }) => languageOk !== undefined),
      ({ languageOk }) => languageOk,
    ),
    longSearchPercent: share(ofKind('long'), ({ searched }) => searched),
    switchedCorrect: `${ofKind('switched').filter(({ correct }) => correct).length} of ${ofKind('switched').length}`,
    meanAgentSteps: Math.round((steps.reduce((a, b) => a + b, 0) / steps.length) * 100) / 100,
    stepsExhausted: results.filter(({ stepsExhausted }) => stepsExhausted).length,
    p95WithSearchMs: p95(results.filter((r) => r.searched).map((r) => r.durationMs)),
    p95WithoutSearchMs: p95(results.filter((r) => !r.searched).map((r) => r.durationMs)),
    neurons: parts.reduce((sum, part) => sum + part.neurons, 0),
  };
}

function reportCases(results) {
  for (const r of results) {
    const mark = r.passed ? 'PASS' : 'FAIL';
    console.log(
      `${mark} ${r.id} [${r.kind}] search=${r.searched} correct=${r.correct}${r.languageOk === undefined ? '' : ` language=${r.languageOk}`}`,
    );
    console.log(`     ${r.reply.replace(/\s+/g, ' ').slice(0, 160)}`);
  }
}

function reportTotals(s) {
  console.log(`\nCases passed: ${s.passed} of ${s.cases}`);
  console.log(
    `Early questions: search ${s.earlySearchPercent} % (NFR-38: at least 80 %), correct ${s.earlyCorrectPercent} % (at least 70 %)`,
  );
  console.log(
    `Ordinary questions: search ${s.ordinarySearchPercent} % (NFR-38: at most 10 %), correct ${s.ordinaryCorrectPercent} %`,
  );
  console.log(
    `Reply language: ${s.languagePercent} % (NFR-47: at least 90 %); long messages: search ${s.longSearchPercent} % (NFR-48: at most 20 %); after a language switch: correct ${s.switchedCorrect} (NFR-49: at least 3 of 5)`,
  );
  console.log(
    `Reply calls per question: ${s.meanAgentSteps} (NFR-40: at most 1.4); steps exhausted: ${s.stepsExhausted}`,
  );
  console.log(
    `p95: with search ${s.p95WithSearchMs} ms, without ${s.p95WithoutSearchMs} ms; neurons: about ${s.neurons}`,
  );
}

// Одна часть на своём сервере. Сбой не бросается, а записывается в результат вместе с тем, что
// успели проверить; quota — дальше запускать нечего.
async function runPart(part) {
  const { conversations } = JSON.parse(
    readFileSync(join(root, 'src', 'evals', 'history-search', `${part}.json`), 'utf8'),
  );
  const server = startEvalServer(port, `eval-agent-${part}`);
  const result = { part, model, date: new Date().toISOString(), complete: false, results: [] };
  try {
    await server.ready();
    result.values = await server.saveSettings(valuesOf(part), model);
    for (const conversation of conversations) {
      await runConversation(server, conversation, result.results);
    }
    result.complete = true;
  } catch (error) {
    result.error = error.message;
    result.quota = error instanceof QuotaExceededError;
  } finally {
    result.neurons = neuronsSpent(server.logs);
    result.calls = callsOf(server.logs);
    await server.stop();
  }
  return result;
}

const unknown = selected.filter((part) => part !== 'none' && !PARTS.includes(part));
if (unknown.length > 0) throw new Error(`Unknown part: ${unknown.join(', ')}`);
mkdirSync(outDir, { recursive: true });
for (const part of PARTS.filter((name) => selected.includes(name))) {
  const result = await runPart(part);
  writeFileSync(resultFile(part), JSON.stringify(result, null, 2));
  console.log(`\n== ${part}: ${result.complete ? 'complete' : `STOPPED — ${result.error}`}`);
  reportCases(result.results);
  if (!result.complete) process.exitCode = 1;
  if (result.quota) break;
}

const saved = PARTS.filter((part) => existsSync(resultFile(part))).map((part) =>
  JSON.parse(readFileSync(resultFile(part), 'utf8')),
);
console.log(`\n== Total (${outDir})`);
for (const part of PARTS) {
  const result = saved.find((item) => item.part === part);
  const passed = result?.results.filter((item) => item.passed).length;
  const state = result
    ? `${result.complete ? 'complete' : 'STOPPED'}, passed ${passed} of ${result.results.length}, ${result.neurons} neurons, ${result.date}`
    : 'no result';
  console.log(`${part}: ${state}`);
}
const checked = saved.filter(({ results }) => results.length > 0);
if (checked.length > 0) reportTotals(totals(checked));
