// Значения настроек по умолчанию и параметры только для чтения (FR-30, FR-32, FR-33, ADR-0006).
// Источник значений по умолчанию — код и файлы промптов в репозитории: MEMORY_POLICY,
// MODEL_CONFIG и src/prompts/web-chat/. Админка их не меняет, только переопределяет.

import compactPrompt from '../../../../../prompts/web-chat/compact.md';
import summarizePrompt from '../../../../../prompts/web-chat/summarize.md';
import systemPrompt from '../../../../../prompts/web-chat/system.md';
import { MODEL_CONFIG } from '../../web-chat/adapters/model-config.js';
import { MEMORY_POLICY } from '../../web-chat/domain/memory-policy.js';

const { reply, fold } = MODEL_CONFIG.call;

export const DEFAULT_SETTINGS = Object.freeze({
  values: Object.freeze({
    windowMaxPairs: MEMORY_POLICY.windowMaxPairs,
    foldPairs: MEMORY_POLICY.foldPairs,
    promptBudgetChars: MEMORY_POLICY.promptBudgetChars,
    summaryMaxChars: MEMORY_POLICY.summaryMaxChars,
    maxMessageLength: MEMORY_POLICY.maxMessageLength,
    replyMaxTokens: reply.maxTokens,
    replyTemperature: reply.temperature,
    summaryMaxTokens: fold.maxTokens,
    summaryTemperature: fold.temperature,
    retentionDays: MEMORY_POLICY.retentionDays,
  }),
  // Пробелы по краям файлов не нужны модели и не проходили бы сравнение с сохранённым текстом.
  prompts: Object.freeze({
    system: systemPrompt.trim(),
    summarize: summarizePrompt.trim(),
    compact: compactPrompt.trim(),
  }),
});

// Ограничение частоты сообщений задано в wrangler.toml (MESSAGE_RATE_LIMITER, ADR-0002);
// здесь только его описание для админки.
export const READ_ONLY = Object.freeze({
  model: MODEL_CONFIG.model,
  attempts: MODEL_CONFIG.attempts,
  replyTimeoutSeconds: reply.timeoutMs / 1000,
  summaryTimeoutSeconds: fold.timeoutMs / 1000,
  browserTimeoutSeconds: 45,
  rateLimitRequests: 10,
  rateLimitPeriodSeconds: 60,
  historyMaxPairs: MEMORY_POLICY.historyMaxPairs,
});

// Настройки в виде, который понимает чат: политика памяти, промпты, параметры вызовов модели.
export function toChatSettings({ values, prompts }) {
  const summaryCall = {
    maxTokens: values.summaryMaxTokens,
    temperature: values.summaryTemperature,
  };
  return {
    policy: {
      ...MEMORY_POLICY,
      windowMaxPairs: values.windowMaxPairs,
      foldPairs: values.foldPairs,
      promptBudgetChars: values.promptBudgetChars,
      summaryMaxChars: values.summaryMaxChars,
      maxMessageLength: values.maxMessageLength,
      retentionDays: values.retentionDays,
    },
    prompts,
    modelConfig: {
      ...MODEL_CONFIG,
      call: {
        reply: { ...reply, maxTokens: values.replyMaxTokens, temperature: values.replyTemperature },
        fold: { ...fold, ...summaryCall },
        compact: { ...MODEL_CONFIG.call.compact, ...summaryCall },
      },
    },
  };
}
