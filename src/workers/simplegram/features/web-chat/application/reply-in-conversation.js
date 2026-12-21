// Сценарий «ответить в разговоре» (FR-10, FR-17…FR-20, ADR-0005): проверить вопрос, при
// необходимости сжать память (компактинг или фолд), спросить модель, проверить ответы схемами.
// Хранилище здесь не трогается: сценарий получает разговор и возвращает новое состояние,
// сохраняет его вызывающий код. Сбой на любом шаге — исключение, разговор не меняется (FR-20).
// Длины — в токенах (ADR-0007): токенизатор приходит зависимостью, в запасном режиме — оценка.
// Этап 6 (ADR-0008): вызов сводки возвращает ещё и факты; после сжатия памяти сценарий ищет в
// долговременной памяти (зависимость recall) и добавляет найденное блоком «Из памяти».
// Этап 7 (ADR-0009): для сравнения с фактом модели — грубая оценка того же промпта и
// usage.prompt_tokens последнего вызова ответа, без фолда и повторов (FR-73, FR-74).
// Этап 9 (ADR-0011): блок закреплённых фактов в каждом промпте (FR-93) и в размере промпта для выбора
// шага (FR-94); сводка получает факты блока и больше их не извлекает (FR-101); подгрузка не
// повторяет факты блока (FR-95). Факты извлекает отдельный сценарий extract-facts.js после ответа.

import { chatReplySchema } from '../../../../../contracts/generated/chat-reply.js';
import { conversationSummarySchema } from '../../../../../contracts/generated/conversation-summary.js';
import { estimateTokens } from '../../../../../platform/tokenizer/estimate.js';
import {
  MEMORY_STEP,
  buildReplyMessages,
  buildSummaryMessages,
  memoryDecision,
  messageTokens,
  messagesTokens,
  pairTokens,
  replyPromptTokens,
  splitForStep,
  summaryTokens,
} from '../domain/conversation-context.js';
import { MEMORY_POLICY } from '../domain/memory-policy.js';
import {
  countRecall,
  recallContent,
  recallLimit,
  searchTerms,
  selectRecall,
} from '../domain/memory-recall.js';
import { assertValidMessageText, normalizeMessageText } from '../domain/message-text.js';
import { selectPinned } from '../domain/pinned-facts.js';
import { ModelBadOutputError, ModelUnavailableError } from './model-errors.js';
import { parseOutput } from './model-output.js';

// Значение из одних пробелов считается ответом не по схеме (FR-14).
function parseReply(output) {
  const parsed = chatReplySchema.safeParse(parseOutput(output));
  return parsed.success ? { value: parsed.data.reply.trim() || null } : { value: null };
}

// Сводка проверяется по схеме; лишние поля ответа (facts этапа 6) не нужны и игнорируются (FR-101).
function parseSummary(output) {
  const data = parseOutput(output);
  const summary = conversationSummarySchema.shape.summary.safeParse(data?.summary);
  if (!summary.success || !summary.data.trim()) return { value: null };
  return { value: summary.data.trim() };
}

const PARSER_BY_KIND = {
  [MEMORY_STEP.reply]: parseReply,
  [MEMORY_STEP.fold]: parseSummary,
  [MEMORY_STEP.compact]: parseSummary,
};

// Один вызов с повтором при ответе не по схеме. usage накапливается по всем вызовам сообщения.
async function askValid(kind, messages, { askModel, attempts }, usage) {
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    const result = await askModel({ kind, messages });
    if (!result.ok) throw Object.assign(new ModelUnavailableError(result.reason), { kind, usage });
    usage.inputTokens += result.usage?.prompt_tokens ?? 0;
    usage.outputTokens += result.usage?.completion_tokens ?? 0;
    const parsed = PARSER_BY_KIND[kind](result.output);
    // inputTokens — usage.prompt_tokens принятого вызова, без прежних попыток (FR-74, FM-038).
    if (parsed.value)
      return { ...parsed, attempts: attempt, inputTokens: result.usage?.prompt_tokens };
  }
  throw Object.assign(new ModelBadOutputError(attempts), { kind, usage });
}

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

async function compressMemory({ step, memory, pinned }, deps, usage) {
  if (step === MEMORY_STEP.reply) return memory;
  const { toSummarize, kept } = splitForStep(step, memory.window, deps.policy);
  const summaryPrompt =
    step === MEMORY_STEP.compact ? deps.prompts.compact : deps.prompts.summarize;
  const messages = buildSummaryMessages({
    summaryPrompt,
    previousSummary: memory.summary,
    pairs: toSummarize,
    pinnedFacts: pinned.facts.map(({ text }) => text),
  });
  const { value } = await askValid(step, messages, deps, usage);
  // Сводка обрезается по границе токена (FR-48).
  const summary = deps.tokenizer.truncate(value, deps.policy.summaryLengthTokens);
  return {
    summary,
    summaryTokens: summaryTokens(deps.tokenizer.count, summary),
    window: kept,
  };
}

// Подгрузка из долговременной памяти (FR-61…FR-65): после сжатия, чтобы знать окно и остаток
// бюджета. Сбой поиска не мешает ответу (FR-64). Факты, уже стоящие в блоке фактов, не повторяются
// (FR-95). Возвращает блок и данные для журнала.
async function recallFromMemory({ question, memory, fixed, pinned }, deps) {
  const none = { content: '', tokens: 0 };
  if (!deps.recall || deps.policy.recallTokens === 0) return { ...none, skipped: 'disabled' };
  const terms = searchTerms(question);
  if (terms.length === 0) return { ...none, skipped: 'no_terms' };
  const budgetLeft = deps.policy.promptBudgetTokens - replyPromptTokens({ ...fixed, ...memory });
  let hits;
  try {
    hits = await deps.recall(terms, { windowSize: memory.window.length });
  } catch (error) {
    return { ...none, failed: error?.name ?? 'Error' };
  }
  const pinnedIds = new Set(pinned.facts.map(({ id }) => id));
  hits = hits.filter((hit) => !(hit.source === 'fact' && pinnedIds.has(hit.id)));
  const { records, tokens } = selectRecall(hits, recallLimit(deps.policy.recallTokens, budgetLeft));
  const found = { facts: countRecall(records, 'fact'), pairs: countRecall(records, 'pair') };
  if (records.length === 0) {
    return { ...none, hits: found, skipped: hits.length > 0 ? 'no_budget' : undefined };
  }
  return { content: recallContent(records), tokens, hits: found };
}

// Вызов ответа. Кроме ответа — грубая оценка его промпта и фактическое число входных токенов
// принятого вызова по usage (FR-73, FR-74): для замера точности подсчёта.
async function answer({ question, memory, pinned, recall }, deps, usage) {
  const messages = buildReplyMessages({
    systemPrompt: deps.prompts.system,
    pinned: pinned.content,
    ...memory,
    recall: recall.content,
    question,
  });
  const { value, attempts, inputTokens } = await askValid(MEMORY_STEP.reply, messages, deps, usage);
  return {
    reply: value,
    attempts,
    roughTokens: messagesTokens(estimateTokens, messages),
    replyInputTokens: inputTokens,
  };
}

// Итог подгрузки для журнала: без текста блока (FR-27).
const recallReport = ({ hits, tokens, skipped, failed }) => ({ hits, tokens, skipped, failed });

// Выбор шага памяти (FR-83): подгрузка в пороге — по наибольшему размеру, её блок собирается после сжатия.
function decideStep(fixed, stored, deps) {
  const recallReserveTokens = deps.recall ? deps.policy.recallTokens : 0;
  return memoryDecision({ ...fixed, ...stored, recallReserveTokens }, deps.policy);
}

// conversation: { summary, summaryTokens?, window: [{ text, reply, tokens? }],
//   facts?: действующие факты от новых к старым [{ id, kind, text, tokens }] }.
// deps: { askModel, tokenizer: { count, truncate }, prompts: { system, summarize, compact, … },
//   attempts, policy?, recall? }. Лимит сообщения в токенах проверяет воркер до вызова (FR-49).
// recall(terms, { windowSize }) — поиск в долговременной памяти разговора вне окна, по релевантности:
//   [{ source: 'fact' | 'pair', text, reply?, tokens }].
export async function replyInConversation(conversation, rawQuestion, dependencies) {
  const deps = { policy: MEMORY_POLICY, ...dependencies };
  const question = normalizeMessageText(rawQuestion);
  assertValidMessageText(question);

  const count = deps.tokenizer.count;
  const usage = { inputTokens: 0, outputTokens: 0 };
  const counted = new Set();
  if (conversation.summary && conversation.summaryTokens === undefined) counted.add('summary');
  const stored = withTokens(conversation, count, counted);
  const pinned = selectPinned(conversation.facts ?? [], deps.policy.pinnedFactsTokens ?? 0, count);
  const fixed = {
    systemTokens: messageTokens(count, deps.prompts.system),
    pinnedTokens: pinned.tokens,
    questionTokens: messageTokens(count, question),
  };
  const decision = decideStep(fixed, stored, deps);
  const { step } = decision;
  const memory = await compressMemory({ step, memory: stored, pinned }, deps, usage);
  if (step !== MEMORY_STEP.reply) counted.add('summary');
  const recall = await recallFromMemory({ question, memory, fixed, pinned }, deps);
  const { reply, attempts, roughTokens, replyInputTokens } = await answer(
    { question, memory, pinned, recall },
    deps,
    usage,
  );
  const pair = { text: question, reply, tokens: pairTokens(count, { text: question, reply }) };
  counted.add(pair);
  const saved = forStorage(
    { summaryTokens: memory.summaryTokens, window: [...memory.window, pair] },
    counted,
    deps.tokenizer.exact !== false,
  );

  return {
    reply,
    step,
    memoryTrigger: decision.trigger,
    promptFillPercent: decision.fillPercent,
    attempts,
    usage,
    textLength: question.length,
    promptTokens: replyPromptTokens({ ...fixed, ...memory, recallTokens: recall.tokens }),
    roughTokens,
    replyInputTokens,
    summary: memory.summary,
    pinnedFacts: pinned.facts.length,
    pinnedFactsTokens: pinned.tokens,
    recall: recallReport(recall),
    ...saved,
  };
}
