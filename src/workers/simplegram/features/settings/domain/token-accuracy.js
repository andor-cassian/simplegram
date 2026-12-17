// Точность подсчёта токенов (docs/specs/token-accuracy.md, ADR-0009): образец на каждый ответ модели
// и сводка для админки. Чистые функции. Коэффициенты только показываются и на бюджет не влияют.
//
// Образец — три числа одного промпта ответа: { rough, tokenizer, actual } —
// грубая оценка «байты / 1,5» (FR-73), токенизатор (promptTokens), usage.prompt_tokens (FR-74).

export const SAMPLES_KEPT = 100;

const round3 = (value) => Math.round(value * 1000) / 1000;
const isPositive = (value) => Number.isFinite(value) && value > 0;

// Образец или null (FR-76): без точного подсчёта или без факта сравнивать нечего (FM-041).
export function accuracySample({ roughTokens, promptTokens, replyInputTokens, tokenizerExact }) {
  if (!tokenizerExact) return null;
  if (![roughTokens, promptTokens, replyInputTokens].every(isPositive)) return null;
  return { rough: roughTokens, tokenizer: promptTokens, actual: replyInputTokens };
}

// Отношение «факт / токенизатор» одного образца.
export const sampleRatio = ({ actual, tokenizer }) => actual / tokenizer;

// Расхождение больше порога (FR-78)? Порог в процентах; ровно на пороге — в пределах.
export function isDrift(sample, driftWarningPercent) {
  return Math.abs(sampleRatio(sample) - 1) > driftWarningPercent / 100 + 1e-9;
}

// Новый образец в конец, не больше SAMPLES_KEPT: самые старые вытесняются (FR-76).
export function appendSample(samples, sample) {
  return [...samples, sample].slice(-SAMPLES_KEPT);
}

// Сводка для админки (FR-79): отношения сумм, наименьшее и наибольшее отношение по ответам,
// число ответов в пределах действующего порога. Без образцов — 0 и null.
export function summarizeAccuracy({ samples, updatedAt }, driftWarningPercent) {
  if (samples.length === 0) {
    return {
      samples: 0,
      tokenizerRatio: null,
      roughRatio: null,
      minRatio: null,
      maxRatio: null,
      driftWarningPercent,
      withinThreshold: 0,
      updatedAt: null,
    };
  }
  const sum = (name) => samples.reduce((total, sample) => total + sample[name], 0);
  const ratios = samples.map(sampleRatio);
  return {
    samples: samples.length,
    tokenizerRatio: round3(sum('actual') / sum('tokenizer')),
    roughRatio: round3(sum('actual') / sum('rough')),
    minRatio: round3(Math.min(...ratios)),
    maxRatio: round3(Math.max(...ratios)),
    driftWarningPercent,
    withinThreshold: samples.filter((sample) => !isDrift(sample, driftWarningPercent)).length,
    updatedAt,
  };
}
