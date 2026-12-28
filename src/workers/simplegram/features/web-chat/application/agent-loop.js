// Агентный цикл ответа (FR-111…FR-117, FR-256…FR-258, ADR-0012, ADR-0018). Шаг — вызов модели ответа.
// Пока инструменты доступны, они передаются полем tools, а ответ приходит обычным текстом; вызов
// выполняется, вызов и результат с ролью tool добавляются в контекст, и модель вызывается снова.
// Последний шаг — по схеме ChatReply без инструментов: после historySearches поисков, повтора
// запроса, по сроку цикла, когда исчерпаны бюджеты результатов или бюджет токенов сообщения
// (FR-113, FR-114, FR-224, FR-225). Шаги цикла не сохраняются (FR-117).

import { messagesTokens, withPlainReplies } from '../domain/conversation-context.js';
import { REPLY_TOKEN_BUDGET } from '../domain/reply-token-budget.js';
import { STEP, parseStep } from './agent-step.js';
import { ModelBadOutputError, ModelUnavailableError } from './model-errors.js';
import { REPEATED, emptyResultTokens, runTool } from './search-tools.js';

// Новый поиск не начинается позже этого срока с начала обработки сообщения (FR-114).
export const SEARCH_DEADLINE_MS = 25_000;
// Вызов ответа не длится дольше этого срока с начала обработки: браузер ждёт 45 с (FR-24, FM-073).
export const ANSWER_DEADLINE_MS = 40_000;
// Тайм-аут вызова не короче: иначе модель не успеет ответить и последний шаг станет ошибкой.
const MIN_CALL_TIMEOUT_MS = 5_000;

// Почему цикл закончился (FR-226): модель ответила сама или инструмент выключен.
const STOP = Object.freeze({
  reply: 'reply',
  searches: 'searches',
  repeated: 'repeated',
  deadline: 'deadline',
  resultBudget: 'result_budget',
  tokenBudget: 'token_budget',
});
export const joinPrompts = (...parts) => parts.filter(Boolean).join('\n\n');

const addUsage = (usage, result) => {
  usage.inputTokens += result.usage?.prompt_tokens ?? 0;
  usage.outputTokens += result.usage?.completion_tokens ?? 0;
};

const unavailable = (result, usage) =>
  Object.assign(new ModelUnavailableError(result.reason), { kind: 'reply', usage });

export const definitionsOf = (tools, { toolDefinitions }) =>
  tools.map(({ name }) => toolDefinitions[name]);

// Один шаг с повтором при ответе не по схеме (FR-14), пока остаётся время (FM-073). Шаг с
// инструментами оставляет MIN_CALL_TIMEOUT_MS последнему вызову, чтобы тот уложился в срок (FR-114).
async function askStep({ messages, tools }, deps, usage, elapsed) {
  const names = tools.map(({ name }) => name);
  const reserve = tools.length > 0 ? MIN_CALL_TIMEOUT_MS : 0;
  for (let attempt = 1; attempt <= deps.attempts; attempt += 1) {
    const timeLeft = ANSWER_DEADLINE_MS - reserve - elapsed();
    if (attempt > 1 && timeLeft < MIN_CALL_TIMEOUT_MS) break;
    const result = await deps.askModel({
      kind: 'reply',
      ...(tools.length > 0 && { tools: definitionsOf(tools, deps) }),
      timeoutMs: Math.max(MIN_CALL_TIMEOUT_MS, timeLeft),
      messages,
    });
    if (!result.ok) throw unavailable(result, usage);
    addUsage(usage, result);
    const step = parseStep(result.output, result.toolCalls, names);
    if (step.kind !== STEP.bad) {
      return { step, attempts: attempt, inputTokens: result.usage?.prompt_tokens };
    }
  }
  throw Object.assign(new ModelBadOutputError(deps.attempts), { kind: 'reply', usage });
}

const NO_HITS = Object.freeze({ facts: 0, pairs: 0, documentChunks: 0 });
const addHits = (total, hits = NO_HITS) => ({
  facts: total.facts + hits.facts,
  pairs: total.pairs + hits.pairs,
  documentChunks: total.documentChunks + hits.documentChunks,
});

// Меньшего остатка бюджета не хватит даже на вызов с пустым результатом (FR-110).
const withMinimum = (tool, count) => ({ ...tool, minimum: emptyResultTokens(tool, count) });

// Состояние цикла одного сообщения. Без инструментов или с historySearches 0 вызов один (FR-113).
function createLoop(messages, tools, deps) {
  const limit = tools.length > 0 ? (deps.policy.historySearches ?? 0) : 0;
  const [system, ...rest] = messages;
  return {
    system: system.content,
    rest,
    limit,
    tools: limit > 0 ? tools.map((tool) => withMinimum(tool, deps.tokenizer.count)) : [],
    startedAt: deps.startedAt ?? Date.now(),
    steps: [],
    calls: [],
    seen: new Set(),
    toolTokens: 0,
    hits: NO_HITS,
    // Наибольшая длина ответа с рассуждениями и вход следующего вызова — для бюджета (FR-224).
    replyMaxTokens: deps.policy.replyMaxTokens ?? 0,
    nextInputTokens: 0,
  };
}

// Инструменты, у которых ещё есть место для результата.
const usableTools = (loop) => loop.tools.filter(({ budget, minimum }) => budget > minimum);
const resultBudget = (loop) => loop.tools.reduce((total, { budget }) => total + budget, 0);

// Хватит ли бюджета на шаг с инструментами и последний шаг, у которого в промпте будет ещё и
// новый результат (FR-224). До первого вызова не проверяется: он помещается всегда.
const withinTokenBudget = (loop, usage) =>
  loop.calls.length === 0 ||
  usage.inputTokens +
    usage.outputTokens +
    2 * (loop.nextInputTokens + loop.replyMaxTokens) +
    resultBudget(loop) <=
    REPLY_TOKEN_BUDGET;

// Почему следующий шаг идёт без инструмента (FR-226); null — инструмент доступен.
function stopReason(loop, elapsedMs, usage) {
  if (loop.calls.length >= loop.limit) return STOP.searches;
  if (loop.calls.at(-1)?.outcome === REPEATED) return STOP.repeated;
  if (elapsedMs > SEARCH_DEADLINE_MS) return STOP.deadline;
  if (usableTools(loop).length === 0) return STOP.resultBudget;
  return withinTokenBudget(loop, usage) ? null : STOP.tokenBudget;
}

// Системный промпт шага: правила доступных инструментов или указание последнего шага.
function stepAddition(loop, tools, deps) {
  if (tools.length > 0) return toolRulesOf(tools, deps);
  return loop.calls.length > 0 ? deps.finalPrompt : '';
}

export const toolRulesOf = (tools, { toolRules = {} }) =>
  joinPrompts(...tools.map(({ name }) => toolRules[name]));

// Сообщения шага. Прежние ответы — в той форме, которой ждём от этого шага (FR-176): обычный текст с
// инструментами, JSON без них.
const stepMessages = (loop, tools, deps) => [
  { role: 'system', content: joinPrompts(loop.system, stepAddition(loop, tools, deps)) },
  ...(tools.length > 0 ? withPlainReplies(loop.rest) : loop.rest),
  ...loop.steps,
];

// Итог цикла для журнала (FR-124).
const loopReport = (loop, stopped) => ({
  agentSteps: loop.calls.length + 1,
  toolCalls: loop.calls.length,
  toolHits: { facts: loop.hits.facts, pairs: loop.hits.pairs },
  documentChunks: loop.hits.documentChunks,
  toolTokens: loop.toolTokens,
  stepsExhausted: stopped !== null,
  stopReason: stopped ?? STOP.reply,
});

function record(loop, { tool, messages, tokens, hits, report, durationMs = 0, errorName }) {
  loop.tools.find(({ name }) => name === tool.name).budget -= tokens;
  loop.toolTokens += tokens;
  loop.hits = addHits(loop.hits, hits);
  loop.steps.push(...messages);
  loop.calls.push({
    step: loop.calls.length + 1,
    tool: tool.name,
    ...report,
    durationMs,
    errorName,
  });
}

// messages — промпт ответа (system первым), tools — инструменты этого сообщения (search-tools.js).
// deps: { askModel, attempts, tokenizer: { count }, policy: { historySearches, replyMaxTokens },
//   toolDefinitions: { имя: описание для поля tools }, toolRules?, finalPrompt?, startedAt? }.
// → { reply, attempts, inputTokens, messages и definitions (последнего шага), agent: { … для журнала }, calls }.
export async function answerWithTools(messages, tools, deps, usage) {
  const loop = createLoop(messages, tools, deps);
  const elapsed = () => Date.now() - loop.startedAt;
  const { count } = deps.tokenizer;
  for (;;) {
    const stopped = loop.tools.length > 0 ? stopReason(loop, elapsed(), usage) : null;
    const offered = stopped === null ? usableTools(loop) : [];
    const prompt = stepMessages(loop, offered, deps);
    const { step, attempts, inputTokens } = await askStep(
      { messages: prompt, tools: offered },
      deps,
      usage,
      elapsed,
    );
    if (step.kind === STEP.reply) {
      const agent = loopReport(loop, stopped);
      return {
        reply: step.reply,
        attempts,
        inputTokens,
        messages: prompt,
        definitions: definitionsOf(offered, deps),
        calls: loop.calls,
        agent,
      };
    }
    const result = await runTool(step, offered, {
      seen: loop.seen,
      number: loop.calls.length + 1,
      count,
    });
    record(loop, result);
    // Точное число токенов сообщает модель; подсчёт нужен, только если она его не вернула.
    loop.nextInputTokens = (inputTokens ?? messagesTokens(count, prompt)) + result.tokens;
  }
}
