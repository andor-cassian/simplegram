// Агентный цикл ответа (FR-111…FR-117, ADR-0012). Шаг — вызов модели ответа. Пока инструмент
// доступен, шаг идёт по схеме AgentStep с описанием search_history в системном промпте; запрос
// инструмента выполняется, запрос и результат добавляются в контекст, и модель вызывается снова.
// Последний шаг — по схеме ChatReply без инструмента: после historySearches поисков, повтора
// запроса, по сроку цикла, когда исчерпан бюджет результатов или бюджет токенов сообщения
// (FR-113, FR-114, FR-224, FR-225). Шаги цикла не сохраняются (FR-117).

import {
  CONTEXT_WRAPPER_TOKENS,
  TOKEN_OVERHEAD,
  messageTokens,
  messagesTokens,
  withStepReplies,
} from '../domain/conversation-context.js';
import {
  SEARCH_RESULT,
  countRecall,
  searchResultContent,
  searchTerms,
  selectRecords,
} from '../domain/memory-recall.js';
import { REPLY_TOKEN_BUDGET } from '../domain/reply-token-budget.js';
import { SEARCH_TOOL, STEP, parseStep } from './agent-step.js';
import { ModelBadOutputError, ModelUnavailableError } from './model-errors.js';

// Новый поиск не начинается позже этого срока с начала обработки сообщения (FR-114).
export const SEARCH_DEADLINE_MS = 25_000;
// Вызов ответа не длится дольше этого срока с начала обработки: браузер ждёт 45 с (FR-24, FM-073).
export const ANSWER_DEADLINE_MS = 40_000;
// Тайм-аут вызова не короче: иначе модель не успеет ответить и последний шаг станет ошибкой.
const MIN_CALL_TIMEOUT_MS = 5_000;
// Меньше этого остатка бюджета результат поиска не поместит ни одной записи.
const MIN_SEARCH_TOKENS = 40;

// Почему цикл закончился (FR-226): модель ответила сама или инструмент выключен.
const STOP = Object.freeze({
  reply: 'reply',
  searches: 'searches',
  repeated: 'repeated',
  deadline: 'deadline',
  resultBudget: 'result_budget',
  tokenBudget: 'token_budget',
});
const REPEATED = 'repeated';

export const joinPrompts = (...parts) => parts.filter(Boolean).join('\n\n');

const requestContent = (step) =>
  JSON.stringify(
    step.kind === STEP.search
      ? { action: SEARCH_TOOL, query: step.query }
      : { action: SEARCH_TOOL },
  );

const addUsage = (usage, result) => {
  usage.inputTokens += result.usage?.prompt_tokens ?? 0;
  usage.outputTokens += result.usage?.completion_tokens ?? 0;
};

const unavailable = (result, usage) =>
  Object.assign(new ModelUnavailableError(result.reason), { kind: 'reply', usage });

// Один шаг с повтором при ответе не по схеме (FR-14), пока остаётся время (FM-073). Шаг с
// инструментом оставляет MIN_CALL_TIMEOUT_MS последнему вызову, чтобы тот уложился в срок (FR-114).
async function askStep({ messages, toolAllowed }, deps, usage, elapsed) {
  const reserve = toolAllowed ? MIN_CALL_TIMEOUT_MS : 0;
  for (let attempt = 1; attempt <= deps.attempts; attempt += 1) {
    const timeLeft = ANSWER_DEADLINE_MS - reserve - elapsed();
    if (attempt > 1 && timeLeft < MIN_CALL_TIMEOUT_MS) break;
    const result = await deps.askModel({
      kind: 'reply',
      withTool: toolAllowed,
      timeoutMs: Math.max(MIN_CALL_TIMEOUT_MS, timeLeft),
      messages,
    });
    if (!result.ok) throw unavailable(result, usage);
    addUsage(usage, result);
    const step = parseStep(result.output, result.toolCalls, { toolAllowed });
    if (step.kind !== STEP.bad) {
      return { step, attempts: attempt, inputTokens: result.usage?.prompt_tokens };
    }
  }
  throw Object.assign(new ModelBadOutputError(deps.attempts), { kind: 'reply', usage });
}

// Найденное в пределах остатка бюджета вместе с запросом модели и обёрткой (FR-110, FM-072).
function fitResult(hits, request, budgetLeft, count) {
  const requestTokens = messageTokens(count, request);
  const limit = budgetLeft - requestTokens - CONTEXT_WRAPPER_TOKENS - TOKEN_OVERHEAD.message;
  const records = selectRecords(hits, Math.max(0, limit));
  for (;;) {
    const content = searchResultContent(records);
    const tokens = requestTokens + messageTokens(count, content);
    if (tokens <= budgetLeft || records.length === 0) return { records, content, tokens };
    records.pop();
  }
}

// Выполнить запрос инструмента: { content, tokens, report } — report для журнала без текстов.
async function runTool(step, { seen, budgetLeft, windowSize, excludeFactIds }, deps) {
  const request = requestContent(step);
  const count = deps.tokenizer.count;
  const startedAt = Date.now();
  const special = (text, outcome, terms = 0) => {
    const content = searchResultContent([], text);
    const tokens = messageTokens(count, request) + messageTokens(count, content);
    return { request, content, tokens, report: { terms, hits: 0, tokens, outcome } };
  };
  if (step.kind === STEP.invalid) return special(`Invalid call: ${step.reason}.`, 'invalid');
  const terms = searchTerms(step.query);
  if (terms.length === 0) return special(SEARCH_RESULT.noTerms, 'no_terms');
  const key = [...terms].sort().join(' ');
  if (seen.has(key)) return special(SEARCH_RESULT.repeated, REPEATED, terms.length);
  seen.add(key);
  let hits;
  try {
    hits = await deps.searchHistory(terms, { windowSize });
  } catch (error) {
    const failed = special(SEARCH_RESULT.unavailable, 'failed', terms.length);
    return { ...failed, errorName: error?.name ?? 'Error' };
  }
  hits = hits.filter((hit) => !(hit.source === 'fact' && excludeFactIds.has(hit.id)));
  const { records, content, tokens } = fitResult(hits, request, budgetLeft, count);
  const found = { facts: countRecall(records, 'fact'), pairs: countRecall(records, 'pair') };
  return {
    request,
    content,
    tokens,
    found,
    report: { terms: terms.length, hits: records.length, tokens, outcome: 'ok' },
    durationMs: Date.now() - startedAt,
  };
}

const addHits = (total, found) => ({
  facts: total.facts + (found?.facts ?? 0),
  pairs: total.pairs + (found?.pairs ?? 0),
});

// Состояние цикла одного сообщения. Инструмент выключен, если нет searchHistory или toolPrompt,
// historySearches 0 или recallTokens 0 (FR-113).
function createLoop(messages, context, deps) {
  const limit = deps.searchHistory && deps.toolPrompt ? (deps.policy.historySearches ?? 0) : 0;
  const toolEnabled = limit > 0 && deps.policy.recallTokens > 0;
  const [system, ...rest] = messages;
  return {
    context,
    system: system.content,
    rest,
    limit,
    toolEnabled,
    startedAt: deps.startedAt ?? Date.now(),
    steps: [],
    calls: [],
    seen: new Set(),
    budgetLeft: toolEnabled ? deps.policy.recallTokens : 0,
    hits: { facts: 0, pairs: 0 },
    // Наибольшая длина ответа с рассуждениями и вход следующего вызова — для бюджета (FR-224).
    replyMaxTokens: deps.policy.replyMaxTokens ?? 0,
    nextInputTokens: 0,
  };
}

// Хватит ли бюджета на шаг с инструментом и последний шаг, у которого в промпте будет ещё и
// новый результат (FR-224). До первого вызова не проверяется: он помещается всегда.
const withinTokenBudget = (loop, usage) =>
  loop.calls.length === 0 ||
  usage.inputTokens +
    usage.outputTokens +
    2 * (loop.nextInputTokens + loop.replyMaxTokens) +
    loop.budgetLeft <=
    REPLY_TOKEN_BUDGET;

// Почему следующий шаг идёт без инструмента (FR-226); null — инструмент доступен.
function stopReason(loop, elapsedMs, usage) {
  if (loop.calls.length >= loop.limit) return STOP.searches;
  if (loop.calls.at(-1)?.outcome === REPEATED) return STOP.repeated;
  if (elapsedMs > SEARCH_DEADLINE_MS) return STOP.deadline;
  if (loop.budgetLeft < MIN_SEARCH_TOKENS) return STOP.resultBudget;
  return withinTokenBudget(loop, usage) ? null : STOP.tokenBudget;
}

// Сообщения шага: системный промпт с описанием инструмента или с указанием последнего шага;
// прежние ответы — в форме схемы этого шага (FR-176).
function stepMessages(loop, toolAllowed, deps) {
  const addition = toolAllowed ? deps.toolPrompt : loop.calls.length > 0 ? deps.finalPrompt : '';
  return [
    { role: 'system', content: joinPrompts(loop.system, addition) },
    ...(toolAllowed ? withStepReplies(loop.rest) : loop.rest),
    ...loop.steps,
  ];
}

// Итог цикла для журнала (FR-124).
const loopReport = (loop, stopped, deps) => ({
  agentSteps: loop.calls.length + 1,
  toolCalls: loop.calls.length,
  toolHits: loop.hits,
  toolTokens: loop.toolEnabled ? deps.policy.recallTokens - loop.budgetLeft : 0,
  stepsExhausted: stopped !== null,
  stopReason: stopped ?? STOP.reply,
});

function record(loop, result) {
  loop.budgetLeft -= result.tokens;
  loop.hits = addHits(loop.hits, result.found);
  loop.steps.push(
    { role: 'assistant', content: result.request },
    { role: 'user', content: result.content },
  );
  loop.calls.push({
    step: loop.calls.length + 1,
    ...result.report,
    durationMs: result.durationMs ?? 0,
    errorName: result.errorName,
  });
}

// messages — промпт ответа (system первым). context: { windowSize, excludeFactIds: Set }.
// deps: { askModel, attempts, tokenizer: { count }, policy: { historySearches, recallTokens, replyMaxTokens },
//   searchHistory?, toolPrompt?, finalPrompt?, startedAt? }.
// → { reply, attempts, inputTokens, messages (последнего шага), agent: { … для журнала }, calls }.
export async function answerWithTools(messages, context, deps, usage) {
  const loop = createLoop(messages, context, deps);
  const elapsed = () => Date.now() - loop.startedAt;
  for (;;) {
    const stopped = loop.toolEnabled ? stopReason(loop, elapsed(), usage) : null;
    const toolAllowed = loop.toolEnabled && stopped === null;
    const prompt = stepMessages(loop, toolAllowed, deps);
    const { step, attempts, inputTokens } = await askStep(
      { messages: prompt, toolAllowed },
      deps,
      usage,
      elapsed,
    );
    if (step.kind === STEP.reply) {
      const agent = loopReport(loop, stopped, deps);
      return {
        reply: step.reply,
        attempts,
        inputTokens,
        messages: prompt,
        calls: loop.calls,
        agent,
      };
    }
    const { seen, budgetLeft } = loop;
    const result = await runTool(step, { ...loop.context, seen, budgetLeft }, deps);
    record(loop, result);
    // Точное число токенов сообщает модель; подсчёт нужен, только если она его не вернула.
    loop.nextInputTokens =
      (inputTokens ?? messagesTokens(deps.tokenizer.count, prompt)) + result.tokens;
  }
}
