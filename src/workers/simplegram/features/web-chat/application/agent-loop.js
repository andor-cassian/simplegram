// Агентный цикл ответа (FR-111…FR-117, ADR-0012). Шаг — вызов модели ответа. Пока инструмент
// доступен, шаг идёт по схеме AgentStep с описанием search_history в системном промпте; запрос
// инструмента выполняется, запрос и результат добавляются в контекст, и модель вызывается снова.
// Последний шаг — по схеме ChatReply без инструмента: после historySearches поисков, по сроку
// цикла или когда бюджет результатов исчерпан (FR-113, FR-114). Шаги цикла не сохраняются (FR-117).

import {
  CONTEXT_WRAPPER_TOKENS,
  TOKEN_OVERHEAD,
  messageTokens,
} from '../domain/conversation-context.js';
import {
  SEARCH_RESULT,
  countRecall,
  searchResultContent,
  searchTerms,
  selectRecords,
} from '../domain/memory-recall.js';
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

export const joinPrompts = (...parts) => parts.filter(Boolean).join('\n\n');

const requestContent = (step) =>
  JSON.stringify(
    step.kind === STEP.search ? { action: SEARCH_TOOL, query: step.query } : { action: SEARCH_TOOL },
  );

// Один шаг с повтором при ответе не по схеме (FR-14), пока остаётся время (FM-073).
async function askStep({ messages, toolAllowed }, deps, usage, elapsed) {
  for (let attempt = 1; attempt <= deps.attempts; attempt += 1) {
    const timeLeft = ANSWER_DEADLINE_MS - elapsed();
    if (attempt > 1 && timeLeft < MIN_CALL_TIMEOUT_MS) break;
    const result = await deps.askModel({
      kind: 'reply',
      withTool: toolAllowed,
      timeoutMs: Math.max(MIN_CALL_TIMEOUT_MS, timeLeft),
      messages,
    });
    if (!result.ok) {
      throw Object.assign(new ModelUnavailableError(result.reason), { kind: 'reply', usage });
    }
    usage.inputTokens += result.usage?.prompt_tokens ?? 0;
    usage.outputTokens += result.usage?.completion_tokens ?? 0;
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
  if (seen.has(key)) return special(SEARCH_RESULT.repeated, 'repeated', terms.length);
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

// messages — промпт ответа (system первым). context: { windowSize, excludeFactIds: Set }.
// deps: { askModel, attempts, tokenizer: { count }, policy: { historySearches, recallTokens },
//   searchHistory?, toolPrompt?, finalPrompt?, startedAt? }. Инструмент выключен, если нет
// searchHistory или toolPrompt, historySearches 0 или recallTokens 0 (FR-113).
// → { reply, attempts, inputTokens, messages (последнего шага), agent: { … для журнала }, calls }.
export async function answerWithTools(messages, context, deps, usage) {
  const startedAt = deps.startedAt ?? Date.now();
  const elapsed = () => Date.now() - startedAt;
  const limit = deps.searchHistory && deps.toolPrompt ? (deps.policy.historySearches ?? 0) : 0;
  const toolEnabled = limit > 0 && deps.policy.recallTokens > 0;
  const [system, ...rest] = messages;
  const steps = [];
  const calls = [];
  const seen = new Set();
  let budgetLeft = toolEnabled ? deps.policy.recallTokens : 0;
  let hits = { facts: 0, pairs: 0 };
  for (;;) {
    const toolAllowed =
      toolEnabled &&
      calls.length < limit &&
      elapsed() <= SEARCH_DEADLINE_MS &&
      budgetLeft >= MIN_SEARCH_TOKENS;
    const prompt = toolAllowed
      ? joinPrompts(system.content, deps.toolPrompt)
      : joinPrompts(system.content, calls.length > 0 ? deps.finalPrompt : '');
    const stepMessages = [{ role: 'system', content: prompt }, ...rest, ...steps];
    const { step, attempts, inputTokens } = await askStep(
      { messages: stepMessages, toolAllowed },
      deps,
      usage,
      elapsed,
    );
    if (step.kind === STEP.reply) {
      return {
        reply: step.reply,
        attempts,
        inputTokens,
        messages: stepMessages,
        calls,
        agent: {
          agentSteps: calls.length + 1,
          toolCalls: calls.length,
          toolHits: hits,
          toolTokens: toolEnabled ? deps.policy.recallTokens - budgetLeft : 0,
          stepsExhausted: toolEnabled && !toolAllowed,
        },
      };
    }
    const result = await runTool(
      step,
      { seen, budgetLeft, windowSize: context.windowSize, excludeFactIds: context.excludeFactIds },
      deps,
    );
    budgetLeft -= result.tokens;
    hits = addHits(hits, result.found);
    steps.push(
      { role: 'assistant', content: result.request },
      { role: 'user', content: result.content },
    );
    calls.push({
      step: calls.length + 1,
      ...result.report,
      durationMs: result.durationMs ?? 0,
      errorName: result.errorName,
    });
  }
}
