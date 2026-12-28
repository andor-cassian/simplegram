// Значения настроек по умолчанию и параметры только для чтения (FR-30, FR-32, FR-33, ADR-0006).
// Источник значений по умолчанию — код и файлы промптов в репозитории: MEMORY_POLICY,
// MODEL_CONFIG и src/prompts/web-chat/. Админка их не меняет, только переопределяет.

import compactPrompt from '../../../../../prompts/web-chat/all-models/compact.md';
import extractPrompt from '../../../../../prompts/web-chat/all-models/extract-facts.md';
import summarizePrompt from '../../../../../prompts/web-chat/all-models/summarize.md';
import { MODEL_CONFIG } from '../../web-chat/adapters/model-config.js';
import { DEFAULT_MODEL } from '../../web-chat/adapters/models/all-models/model-list.js';
import { MEMORY_POLICY } from '../../web-chat/domain/memory-policy.js';

const { reply, fold } = MODEL_CONFIG.call;

// Порог предупреждения tokens.accuracy_drift по умолчанию — допуск NFR-17 (FR-81).
const DRIFT_WARNING_PERCENT = 3;

export const DEFAULT_SETTINGS = Object.freeze({
  values: Object.freeze({
    promptBudgetTokens: MEMORY_POLICY.promptBudgetTokens,
    windowMaxTokens: MEMORY_POLICY.windowMaxTokens,
    windowAfterFoldTokens: MEMORY_POLICY.windowAfterFoldTokens,
    summaryLengthTokens: MEMORY_POLICY.summaryLengthTokens,
    maxMessageTokens: MEMORY_POLICY.maxMessageTokens,
    replyMaxTokens: reply.maxTokens,
    replyTemperature: reply.temperature,
    summaryTemperature: fold.temperature,
    retentionDays: MEMORY_POLICY.retentionDays,
    recallTokens: MEMORY_POLICY.recallTokens,
    driftWarningPercent: DRIFT_WARNING_PERCENT,
    compressAtPercent: MEMORY_POLICY.compressAtPercent,
    pinnedFactsTokens: MEMORY_POLICY.pinnedFactsTokens,
    historySearches: MEMORY_POLICY.historySearches,
    documentTokens: MEMORY_POLICY.documentTokens,
  }),
  // Пробелы по краям файлов не нужны модели и не проходили бы сравнение с сохранённым текстом.
  prompts: Object.freeze({
    system: DEFAULT_MODEL.systemPrompt,
    summarize: summarizePrompt.trim(),
    compact: compactPrompt.trim(),
    extract: extractPrompt.trim(),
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

// Запас max_tokens вызова сводки сверх длины сводки — на JSON-обёртку ответа (FR-44).
// С этапа 9 сводка не возвращает факты: их извлекает отдельный вызов (FR-96, FR-101).
export const SUMMARY_MAX_TOKENS_RESERVE = 100;

// Настройки в виде, который понимает чат: политика памяти, промпты, параметры вызовов модели.
export function toChatSettings({ values, prompts }) {
  const summaryCall = {
    maxTokens: values.summaryLengthTokens + SUMMARY_MAX_TOKENS_RESERVE,
    temperature: values.summaryTemperature,
  };
  return {
    policy: {
      ...MEMORY_POLICY,
      promptBudgetTokens: values.promptBudgetTokens,
      windowMaxTokens: values.windowMaxTokens,
      windowAfterFoldTokens: values.windowAfterFoldTokens,
      summaryLengthTokens: values.summaryLengthTokens,
      maxMessageTokens: values.maxMessageTokens,
      retentionDays: values.retentionDays,
      recallTokens: values.recallTokens,
      driftWarningPercent: values.driftWarningPercent,
      compressAtPercent: values.compressAtPercent,
      pinnedFactsTokens: values.pinnedFactsTokens,
      historySearches: values.historySearches,
      documentTokens: values.documentTokens,
      replyMaxTokens: values.replyMaxTokens + DEFAULT_MODEL.reasoningTokens,
    },
    prompts,
    modelConfig: {
      ...MODEL_CONFIG,
      call: {
        reply: { ...reply, maxTokens: values.replyMaxTokens, temperature: values.replyTemperature },
        fold: { ...fold, ...summaryCall },
        compact: { ...MODEL_CONFIG.call.compact, ...summaryCall },
        extract: MODEL_CONFIG.call.extract,
      },
    },
  };
}
