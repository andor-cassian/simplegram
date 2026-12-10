// Сценарий «ответить в разговоре» (FR-10, FR-17…FR-20, ADR-0005): проверить вопрос, при
// необходимости сжать память (компактинг или фолд), спросить модель, проверить ответы схемами.
// Хранилище здесь не трогается: сценарий получает разговор и возвращает новое состояние,
// сохраняет его вызывающий код. Сбой на любом шаге — исключение, разговор не меняется (FR-20).

import { chatReplySchema } from '../../../../../contracts/generated/chat-reply.js';
import { conversationSummarySchema } from '../../../../../contracts/generated/conversation-summary.js';
import {
  MEMORY_STEP,
  buildReplyMessages,
  buildSummaryMessages,
  chooseMemoryStep,
  promptLength,
  splitForStep,
  worstCaseFoldedPrompt,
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

function chooseStep({ summary, window, question }, prompts, policy) {
  const context = { systemPrompt: prompts.system, window, question };
  return chooseMemoryStep(
    {
      replyPromptLength: promptLength(buildReplyMessages({ ...context, summary })),
      windowSize: window.length,
      foldedPromptLength: promptLength(worstCaseFoldedPrompt(context, policy)),
    },
    policy,
  );
}

async function compressMemory(step, { summary, window }, deps, usage) {
  if (step === MEMORY_STEP.reply) return { summary, window };
  const { toSummarize, kept } = splitForStep(step, window, deps.policy);
  const summaryPrompt =
    step === MEMORY_STEP.compact ? deps.prompts.compact : deps.prompts.summarize;
  const messages = buildSummaryMessages({
    summaryPrompt,
    previousSummary: summary,
    pairs: toSummarize,
  });
  const { value } = await askValid(step, messages, deps, usage);
  return { summary: value.slice(0, deps.policy.summaryMaxChars), window: kept };
}

// conversation: { summary, window: [{ text, reply }] }.
// deps: { askModel, prompts: { system, summarize, compact }, attempts, policy? }.
export async function replyInConversation(conversation, rawQuestion, dependencies) {
  const deps = { policy: MEMORY_POLICY, ...dependencies };
  const question = normalizeMessageText(rawQuestion);
  assertValidMessageText(question, deps.policy.maxMessageLength);

  const usage = { inputTokens: 0, outputTokens: 0 };
  const step = chooseStep({ ...conversation, question }, deps.prompts, deps.policy);
  const memory = await compressMemory(step, conversation, deps, usage);
  const messages = buildReplyMessages({ systemPrompt: deps.prompts.system, ...memory, question });
  const { value: reply, attempts } = await askValid(MEMORY_STEP.reply, messages, deps, usage);

  return {
    reply,
    step,
    attempts,
    usage,
    textLength: question.length,
    promptChars: promptLength(messages),
    summary: memory.summary,
    window: [...memory.window, { text: question, reply }],
  };
}
