// Сценарий «ответить в разговоре» (FR-10, ADR-0005): проверить вопрос, собрать промпт, спросить
// модель, проверить ответ схемой. Хранилище здесь не трогается: сценарий получает разговор и
// возвращает новое состояние, сохраняет его вызывающий код. Сбой — исключение, разговор не
// меняется (FR-20). Длины — в токенах (ADR-0007), в запасном режиме — оценка.
// Этап 7 (ADR-0009): для сравнения с фактом модели — грубая оценка того же промпта и
// usage.prompt_tokens последнего вызова ответа, без повторов (FR-73, FR-74).
// Этап 9 (ADR-0011): блок закреплённых фактов в каждом промпте (FR-93) и в размере промпта для выбора
// шага (FR-94). Факты извлекает отдельный сценарий extract-facts.js после ответа.
// Этап 10 (ADR-0012): ответ идёт агентным циклом agent-loop.js, модель сама вызывает search_history.
// ADR-0018, ADR-0019: найденное в документах стоит перед вопросом, search_documents — второй инструмент.
// ADR-0013: память сжимает compress-memory.js в фоне после ответа. Здесь только выбирается шаг
// сжатия; промпт больше бюджета собирается из самых новых пар (FR-127, FR-129).

import { estimateTokens } from '../../../../../platform/tokenizer/estimate.js';
import {
  buildReplyMessages,
  definitionsTokens,
  memoryDecision,
  messageTokens,
  messagesTokens,
  newestFittingPairs,
  pairTokens,
  replyPromptTokens,
  summaryTokens,
  withPlainReplyTokens,
} from '../domain/conversation-context.js';
import { firstSearchLimit, selectDocuments } from '../domain/document-recall.js';
import { MEMORY_POLICY } from '../domain/memory-policy.js';
import { assertValidMessageText, normalizeMessageText } from '../domain/message-text.js';
import { selectPinned } from '../domain/pinned-facts.js';
import { answerWithTools, definitionsOf, joinPrompts, toolRulesOf } from './agent-loop.js';
import { documentsTool, historyTool } from './search-tools.js';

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
async function answer({ question, memory, pinned, documents, tools }, deps, usage) {
  const messages = buildReplyMessages({
    systemPrompt: deps.prompts.system,
    pinned: pinned.content,
    ...memory,
    documents: documents.content,
    question,
  });
  const result = await answerWithTools(messages, tools, deps, usage);
  const roughTokens =
    messagesTokens(estimateTokens, result.messages) +
    definitionsTokens(estimateTokens, result.definitions);
  return { ...result, roughTokens };
}

// Подсчёт того же промпта (FR-52): последний шаг мог идти без инструментов, тогда у него другое
// указание в конце системного промпта и ответы окна в JSON. Пары заново не считаются (FR-46).
function sentTokens({ messages, definitions, agent }, { stored, memory, fixed, documents }, count) {
  const pairs = stored.window.slice(stored.window.length - memory.window.length);
  return replyPromptTokens({
    ...fixed,
    ...memory,
    systemTokens: messageTokens(count, messages[0]) + definitionsTokens(count, definitions),
    window: definitions.length > 0 ? withPlainReplyTokens(count, pairs) : pairs,
    documentsTokens: documents.block.tokens,
    recallTokens: agent.toolTokens,
  });
}

const mayUseTools = ({ policy }) => (policy.historySearches ?? 0) > 0;

// Поиск до ответа (FR-255, FR-259): блок документов и инструмент с остатком бюджета. Инструмента нет,
// если документов нет или поиск по ним выключен.
function planDocuments(found, deps) {
  const { count } = deps.tokenizer;
  const budget = deps.policy.documentTokens ?? 0;
  if (budget === 0 || !found?.isAvailable) {
    return { block: selectDocuments([], 0, count), tool: null };
  }
  const hasTool = Boolean(deps.searchDocuments) && mayUseTools(deps);
  const block = selectDocuments(found.chunks, firstSearchLimit(budget, hasTool), count);
  const shownIds = new Set(block.chunks.map(({ id }) => id));
  const { searchDocuments } = deps;
  return {
    block,
    tool: hasTool
      ? documentsTool({ searchDocuments, budget: budget - block.tokens, shownIds })
      : null,
  };
}

// search_history предлагается, только если есть что искать: пары вне промпта или факты вне блока
// (FR-133). windowSize — сколько последних пар уже в промпте.
function planHistory({ hasHidden, windowSize, pinned }, deps) {
  const budget = deps.policy.recallTokens ?? 0;
  if (!hasHidden || !deps.searchHistory || !mayUseTools(deps) || budget === 0) return null;
  const excludeFactIds = new Set(pinned.facts.map(({ id }) => id));
  return historyTool({ searchHistory: deps.searchHistory, budget, windowSize, excludeFactIds });
}

// Выбор шага памяти (FR-83): результаты search_history в пороге — по наибольшему размеру. Документы в
// порог не входят: они живут одно сообщение, и сжимать ради них разговор незачем.
function decideStep(parts, stored, historyBudget, policy) {
  return memoryDecision({ ...parts, ...stored, recallReserveTokens: historyBudget }, policy);
}

// Неизменные части промпта ответа в токенах. Правила и описания инструментов — тоже часть промпта
// (FR-110): описания модель получает полем tools.
function fixedParts({ pinned, question, tools }, deps) {
  const { count } = deps.tokenizer;
  const addition = toolRulesOf(tools, deps);
  return {
    systemTokens:
      messageTokens(count, joinPrompts(deps.prompts.system, addition)) +
      definitionsTokens(count, definitionsOf(tools, deps)),
    pinnedTokens: pinned.tokens,
    questionTokens: messageTokens(count, question),
  };
}

// Что входит в промпт: пары, которые помещаются вместе с документами и местом под результаты
// инструментов. Если часть пар не вошла, есть что искать в истории — промпт собирается заново.
function planPrompt({ stored, pinned, question, hasHidden, documents }, deps) {
  const history = planHistory({ hasHidden, windowSize: 0, pinned }, deps);
  const tools = [history, documents.tool].filter(Boolean);
  const fixed = fixedParts({ pinned, question, tools }, deps);
  const inPrompt =
    tools.length > 0 ? withPlainReplyTokens(deps.tokenizer.count, stored.window) : stored.window;
  const window = newestFittingPairs(
    {
      ...fixed,
      ...stored,
      window: inPrompt,
      documentsTokens: documents.block.tokens,
      recallTokens: tools.reduce((total, { budget }) => total + budget, 0),
    },
    deps.policy,
  );
  if (!hasHidden && window.length < stored.window.length) {
    return planPrompt({ stored, pinned, question, documents, hasHidden: true }, deps);
  }
  const windowSize = window.length;
  return {
    fixed,
    // Для порога сжатия — без правил и инструмента документов (FR-259).
    foldable: fixedParts({ pinned, question, tools: [history].filter(Boolean) }, deps),
    historyBudget: history?.budget ?? 0,
    tools: history
      ? [planHistory({ hasHidden, windowSize, pinned }, deps), documents.tool].filter(Boolean)
      : tools,
    memory: { ...stored, window },
  };
}

// Разговор с посчитанными длинами и блоком закреплённых фактов.
function readConversation(conversation, deps) {
  const { count } = deps.tokenizer;
  const counted = new Set();
  if (conversation.summary && conversation.summaryTokens === undefined) counted.add('summary');
  const stored = withTokens(conversation, count, counted);
  const pinned = selectPinned(conversation.facts ?? [], deps.policy.pinnedFactsTokens ?? 0, count);
  const hasHidden =
    Boolean(conversation.hasOlderPairs) || (conversation.facts?.length ?? 0) > pinned.facts.length;
  return { stored, counted, pinned, hasHidden };
}

// Числа о документах для журнала: найденное до ответа и инструментом (FR-262).
const withDocuments = (agent, block) => ({
  ...agent,
  documentChunks: agent.documentChunks + block.chunks.length,
  documentsTokens: block.tokens,
});

const DEFAULT_DEPS = Object.freeze({ policy: MEMORY_POLICY, toolDefinitions: {} });

// conversation: { summary, summaryTokens?, window: [{ text, reply, tokens? }],
//   hasOlderPairs?: есть пары старше окна,
//   facts?: действующие факты от новых к старым [{ id, kind, text, tokens }],
//   documents?: найденное до ответа { isAvailable, chunks: [{ id, text, tokens }] } }.
// deps: { askModel, tokenizer: { count }, prompts: { system }, attempts, policy?, searchHistory?,
//   searchDocuments?, toolDefinitions?, toolRules?, finalPrompt?, startedAt? }.
// Лимит сообщения в токенах проверяет воркер (FR-49).
// searchHistory(terms, { windowSize }) — поиск в памяти разговора вне окна, по релевантности:
//   [{ source: 'fact' | 'pair', id?, seq?, text, reply?, tokens, createdAt?, firstPair? }].
// searchDocuments(query) → { status, chunks } — поиск по документам (FR-256).
// → { reply, step — какое сжатие нужно после ответа, trimmedPairs, window с новой парой, … }.
export async function replyInConversation(conversation, rawQuestion, dependencies) {
  const deps = { ...DEFAULT_DEPS, startedAt: Date.now(), ...dependencies };
  const question = normalizeMessageText(rawQuestion);
  assertValidMessageText(question);
  const { count } = deps.tokenizer;
  const usage = { inputTokens: 0, outputTokens: 0 };
  const { stored, counted, pinned, hasHidden } = readConversation(conversation, deps);
  const documents = planDocuments(conversation.documents, deps);
  const plan = planPrompt({ stored, pinned, question, hasHidden, documents }, deps);
  const { fixed, memory, tools } = plan;
  const decision = decideStep(plan.foldable, stored, plan.historyBudget, deps.policy);
  const answered = await answer(
    { question, memory, pinned, documents: documents.block, tools },
    deps,
    usage,
  );
  const { reply, agent } = answered;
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
    attempts: answered.attempts,
    usage,
    textLength: question.length,
    promptTokens: sentTokens(answered, { stored, memory, fixed, documents }, count),
    roughTokens: answered.roughTokens,
    replyInputTokens: answered.inputTokens,
    summary: stored.summary,
    pinnedFacts: pinned.facts.length,
    pinnedFactsTokens: pinned.tokens,
    agent: withDocuments(agent, documents.block),
    toolCalls: answered.calls,
    ...saved,
  };
}
