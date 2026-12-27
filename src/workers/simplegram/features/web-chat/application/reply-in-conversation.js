// Сценарий «ответить в разговоре» (FR-10, ADR-0005): проверить вопрос, собрать промпт, спросить
// модель, проверить ответ схемой. Хранилище здесь не трогается: сценарий получает разговор и
// возвращает новое состояние, сохраняет его вызывающий код. Сбой — исключение, разговор не
// меняется (FR-20). Длины — в токенах (ADR-0007), в запасном режиме — оценка.
// Этап 7 (ADR-0009): для сравнения с фактом модели — грубая оценка того же промпта и
// usage.prompt_tokens последнего вызова ответа, без повторов (FR-73, FR-74).
// Этап 9 (ADR-0011): блок закреплённых фактов в каждом промпте (FR-93) и в размере промпта для выбора
// шага (FR-94). Факты извлекает отдельный сценарий extract-facts.js после ответа.
// Этап 10 (ADR-0012): ответ идёт агентным циклом agent-loop.js, модель сама вызывает search_history.
// ADR-0013: память сжимает compress-memory.js в фоне после ответа. Здесь только выбирается шаг
// сжатия; промпт больше бюджета собирается из самых новых пар (FR-127, FR-129).

import { estimateTokens } from '../../../../../platform/tokenizer/estimate.js';
import {
  buildReplyMessages,
  memoryDecision,
  messageTokens,
  messagesTokens,
  newestFittingPairs,
  pairTokens,
  replyPromptTokens,
  summaryTokens,
  withStepReplyTokens,
} from '../domain/conversation-context.js';
import { MEMORY_POLICY } from '../domain/memory-policy.js';
import { assertValidMessageText, normalizeMessageText } from '../domain/message-text.js';
import { selectPinned } from '../domain/pinned-facts.js';
import { answerWithTools, joinPrompts } from './agent-loop.js';

// Пары и сводка, сохранённые до этапа 5, ещё без числа токенов: досчитываются один раз (FR-47).
// counted — пары, посчитанные в этом запросе: их числа не сохраняются, если подсчёт был оценкой.
function withTokens({ summary, summaryTokens: savedSummaryTokens, window }, count, counted) {
  return {
    summary,
    summaryTokens: savedSummaryTokens ?? summaryTokens(count, summary),
    window: window.map((pair) => {
      if (pair.tokens !== undefined) return pair;
      const withCount = { ...pair, tokens: pairTokens(count, pair) };
      counted.add(withCount);
      return withCount;
    }),
  };
}

// Оценка «байты / 1,5» не сохраняется как точное число (AUD-2026-004, FR-53): пары и сводка,
// посчитанные в запросе без словаря, сохраняются без числа и будут досчитаны точно потом.
function forStorage({ summaryTokens: tokens, window }, counted, isExact) {
  if (isExact) return { summaryTokens: tokens, window };
  return {
    summaryTokens: counted.has('summary') ? undefined : tokens,
    window: window.map((pair) =>
      counted.has(pair) ? { text: pair.text, reply: pair.reply } : pair,
    ),
  };
}

// Ответ агентным циклом (FR-111…FR-117). Кроме ответа — грубая оценка промпта последнего шага
// и фактическое число входных токенов принятого вызова по usage (FR-73, FR-74).
async function answer({ question, memory, pinned }, deps, usage) {
  const messages = buildReplyMessages({
    systemPrompt: deps.prompts.system,
    pinned: pinned.content,
    ...memory,
    question,
  });
  const context = {
    windowSize: memory.window.length,
    excludeFactIds: new Set(pinned.facts.map(({ id }) => id)),
  };
  const result = await answerWithTools(messages, context, deps, usage);
  return { ...result, roughTokens: messagesTokens(estimateTokens, result.messages) };
}

// Инструмент включён (FR-113): тогда его описание входит в системный промпт, а бюджет результатов —
// в порог сжатия (FR-110).
const toolEnabled = (deps) =>
  Boolean(deps.searchHistory && deps.toolPrompt) &&
  (deps.policy.historySearches ?? 0) > 0 &&
  deps.policy.recallTokens > 0;

const withoutTool = (deps) => ({ ...deps, searchHistory: undefined });

// Выбор шага памяти (FR-83): результаты поиска в пороге — по наибольшему размеру.
function decideStep(fixed, stored, deps) {
  const recallReserveTokens = toolEnabled(deps) ? deps.policy.recallTokens : 0;
  return memoryDecision({ ...fixed, ...stored, recallReserveTokens }, deps.policy);
}

// Неизменные части промпта ответа в токенах. Описание инструмента — часть системного промпта
// на шагах с инструментом (FR-110).
const fixedParts = ({ pinned, question }, deps) => ({
  systemTokens: messageTokens(
    deps.tokenizer.count,
    toolEnabled(deps) ? joinPrompts(deps.prompts.system, deps.toolPrompt) : deps.prompts.system,
  ),
  pinnedTokens: pinned.tokens,
  questionTokens: messageTokens(deps.tokenizer.count, question),
});

// Что входит в промпт. Инструмент предлагается, только если есть что искать: пары вне промпта или
// факты вне блока (FR-133). Если часть пар в промпт не вошла, искать уже есть что — промпт
// собирается заново с местом под инструмент.
function planPrompt({ stored, pinned, question, hasHidden }, deps) {
  const planDeps = hasHidden ? deps : withoutTool(deps);
  const fixed = fixedParts({ pinned, question }, planDeps);
  const recallTokens = toolEnabled(planDeps) ? planDeps.policy.recallTokens : 0;
  const inPrompt = toolEnabled(planDeps)
    ? withStepReplyTokens(deps.tokenizer.count, stored.window)
    : stored.window;
  const window = newestFittingPairs(
    { ...fixed, ...stored, window: inPrompt, recallTokens },
    deps.policy,
  );
  if (!hasHidden && window.length < stored.window.length) {
    return planPrompt({ stored, pinned, question, hasHidden: true }, deps);
  }
  return { fixed, deps: planDeps, memory: { ...stored, window } };
}

// conversation: { summary, summaryTokens?, window: [{ text, reply, tokens? }],
//   hasOlderPairs?: есть пары старше окна,
//   facts?: действующие факты от новых к старым [{ id, kind, text, tokens }] }.
// deps: { askModel, tokenizer: { count }, prompts: { system }, attempts, policy?, searchHistory?,
//   toolPrompt?, finalPrompt?, startedAt? }. Лимит сообщения в токенах проверяет воркер (FR-49).
// searchHistory(terms, { windowSize }) — поиск в памяти разговора вне окна, по релевантности:
//   [{ source: 'fact' | 'pair', id?, seq?, text, reply?, tokens, createdAt?, firstPair? }].
// → { reply, step — какое сжатие нужно после ответа, trimmedPairs, window с новой парой, … }.
export async function replyInConversation(conversation, rawQuestion, dependencies) {
  const deps = { policy: MEMORY_POLICY, startedAt: Date.now(), ...dependencies };
  const question = normalizeMessageText(rawQuestion);
  assertValidMessageText(question);

  const count = deps.tokenizer.count;
  const usage = { inputTokens: 0, outputTokens: 0 };
  const counted = new Set();
  if (conversation.summary && conversation.summaryTokens === undefined) counted.add('summary');
  const stored = withTokens(conversation, count, counted);
  const pinned = selectPinned(conversation.facts ?? [], deps.policy.pinnedFactsTokens ?? 0, count);
  const hasHidden =
    Boolean(conversation.hasOlderPairs) || (conversation.facts?.length ?? 0) > pinned.facts.length;
  const plan = planPrompt({ stored, pinned, question, hasHidden }, deps);
  const { fixed, memory } = plan;
  const decision = decideStep(fixed, stored, plan.deps);
  const { reply, attempts, roughTokens, inputTokens, agent, calls } = await answer(
    { question, memory, pinned },
    plan.deps,
    usage,
  );
  const pair = { text: question, reply, tokens: pairTokens(count, { text: question, reply }) };
  counted.add(pair);
  const saved = forStorage(
    { summaryTokens: stored.summaryTokens, window: [...stored.window, pair] },
    counted,
    deps.tokenizer.exact !== false,
  );

  return {
    reply,
    step: decision.step,
    trimmedPairs: stored.window.length - memory.window.length,
    memoryTrigger: decision.trigger,
    promptFillPercent: decision.fillPercent,
    attempts,
    usage,
    textLength: question.length,
    promptTokens: replyPromptTokens({ ...fixed, ...memory, recallTokens: agent.toolTokens }),
    roughTokens,
    replyInputTokens: inputTokens,
    summary: stored.summary,
    pinnedFacts: pinned.facts.length,
    pinnedFactsTokens: pinned.tokens,
    agent,
    toolCalls: calls,
    ...saved,
  };
}
