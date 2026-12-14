// Сценарий «ответить в разговоре» (FR-10, FR-17…FR-20, ADR-0005): проверить вопрос, при
// необходимости сжать память (компактинг или фолд), спросить модель, проверить ответы схемами.
// Хранилище здесь не трогается: сценарий получает разговор и возвращает новое состояние,
// сохраняет его вызывающий код. Сбой на любом шаге — исключение, разговор не меняется (FR-20).
// Длины — в токенах (ADR-0007): токенизатор приходит зависимостью, в запасном режиме — оценка.

import { chatReplySchema } from '../../../../../contracts/generated/chat-reply.js';
import { conversationSummarySchema } from '../../../../../contracts/generated/conversation-summary.js';
import {
  MEMORY_STEP,
  buildReplyMessages,
  buildSummaryMessages,
  chooseMemoryStep,
  messageTokens,
  pairTokens,
  replyPromptTokens,
  splitForStep,
  summaryTokens,
} from '../domain/conversation-context.js';
import { MEMORY_POLICY } from '../domain/memory-policy.js';
import { assertValidMessageText, normalizeMessageText } from '../domain/message-text.js';
import { ModelBadOutputError, ModelUnavailableError } from './model-errors.js';

// Workers AI отдаёт structured output объектом или строкой JSON — принимаются оба вида.
// Значение из одних пробелов считается ответом не по схеме (FR-14).
function parseField(output, schema, field) {
  let value = output;
  if (typeof output === 'string') {
    try {
      value = JSON.parse(output);
    } catch {
      return null;
    }
  }
  const parsed = schema.safeParse(value);
  return parsed.success ? parsed.data[field].trim() || null : null;
}

const OUTPUT_BY_KIND = {
  [MEMORY_STEP.reply]: { schema: chatReplySchema, field: 'reply' },
  [MEMORY_STEP.fold]: { schema: conversationSummarySchema, field: 'summary' },
  [MEMORY_STEP.compact]: { schema: conversationSummarySchema, field: 'summary' },
};

// Один вызов с повтором при ответе не по схеме. usage накапливается по всем вызовам сообщения.
async function askValid(kind, messages, { askModel, attempts }, usage) {
  const { schema, field } = OUTPUT_BY_KIND[kind];
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    const result = await askModel({ kind, messages });
    if (!result.ok) throw Object.assign(new ModelUnavailableError(result.reason), { kind, usage });
    usage.inputTokens += result.usage?.prompt_tokens ?? 0;
    usage.outputTokens += result.usage?.completion_tokens ?? 0;
    const value = parseField(result.output, schema, field);
    if (value) return { value, attempts: attempt };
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

async function compressMemory(step, memory, deps, usage) {
  if (step === MEMORY_STEP.reply) return memory;
  const { toSummarize, kept } = splitForStep(step, memory.window, deps.policy);
  const summaryPrompt =
    step === MEMORY_STEP.compact ? deps.prompts.compact : deps.prompts.summarize;
  const messages = buildSummaryMessages({
    summaryPrompt,
    previousSummary: memory.summary,
    pairs: toSummarize,
  });
  const { value } = await askValid(step, messages, deps, usage);
  // Сводка обрезается по границе токена (FR-48).
  const summary = deps.tokenizer.truncate(value, deps.policy.summaryLengthTokens);
  return { summary, summaryTokens: summaryTokens(deps.tokenizer.count, summary), window: kept };
}

// conversation: { summary, summaryTokens?, window: [{ text, reply, tokens? }] }.
// deps: { askModel, tokenizer: { count, truncate }, prompts: { system, summarize, compact },
//   attempts, policy? }. Лимит сообщения в токенах проверяет воркер до вызова (FR-49).
export async function replyInConversation(conversation, rawQuestion, dependencies) {
  const deps = { policy: MEMORY_POLICY, ...dependencies };
  const question = normalizeMessageText(rawQuestion);
  assertValidMessageText(question);

  const count = deps.tokenizer.count;
  const usage = { inputTokens: 0, outputTokens: 0 };
  const counted = new Set();
  if (conversation.summary && conversation.summaryTokens === undefined) counted.add('summary');
  const stored = withTokens(conversation, count, counted);
  const fixed = {
    systemTokens: messageTokens(count, deps.prompts.system),
    questionTokens: messageTokens(count, question),
  };
  const step = chooseMemoryStep({ ...fixed, ...stored }, deps.policy);
  const memory = await compressMemory(step, stored, deps, usage);
  if (step !== MEMORY_STEP.reply) counted.add('summary');
  const messages = buildReplyMessages({ systemPrompt: deps.prompts.system, ...memory, question });
  const { value: reply, attempts } = await askValid(MEMORY_STEP.reply, messages, deps, usage);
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
    attempts,
    usage,
    textLength: question.length,
    promptTokens: replyPromptTokens({ ...fixed, ...memory }),
    summary: memory.summary,
    ...saved,
  };
}
