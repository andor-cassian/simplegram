// Сценарий «сжать память разговора» (FR-19, FR-127, FR-128, ADR-0013): фолд или компактинг в фоне,
// после ответа посетителю. Хранилище здесь не трогается: сценарий возвращает новую сводку и число
// свёрнутых пар, записывает их вызывающий код. Исключений нет — сбой возвращается данными и на
// разговор не влияет.

import { conversationSummarySchema } from '../../../../../contracts/generated/conversation-summary.js';
import {
  buildSummaryMessages,
  pairTokens,
  splitForStep,
  summaryTokens,
} from '../domain/conversation-context.js';
import { selectPinned } from '../domain/pinned-facts.js';
import { parseOutput } from './model-output.js';

// Сводка проверяется по схеме; лишние поля ответа не нужны и игнорируются (FR-101).
function parseSummary(output) {
  const summary = conversationSummarySchema.shape.summary.safeParse(parseOutput(output)?.summary);
  return summary.success ? summary.data.trim() : '';
}

// Вызов сводки с повтором при ответе не по схеме (FR-19).
async function askSummary(step, messages, { askModel, attempts }) {
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    const result = await askModel({ kind: step, messages });
    if (!result.ok) return { reason: result.reason };
    const summary = parseSummary(result.output);
    if (summary) return { summary };
  }
  return { reason: 'bad_output' };
}

// input: { step: 'fold' | 'compact', summary, pairs — пары окна, которые можно свернуть,
//   facts — действующие факты от новых к старым }.
// deps: { askModel, attempts, policy, prompts: { summarize, compact }, tokenizer }.
// → { status: 'ok', summary, summaryTokens?, folded } | { status: 'skipped' } — сворачивать нечего
//   | { status: 'failed', reason }.
export async function compressMemory({ step, summary, pairs, facts }, deps) {
  const { count, truncate } = deps.tokenizer;
  const counted = pairs.map((pair) => ({
    ...pair,
    tokens: pair.tokens ?? pairTokens(count, pair),
  }));
  const { toSummarize } = splitForStep(step, counted, deps.policy);
  if (toSummarize.length === 0) return { status: 'skipped' };
  const pinned = selectPinned(facts, deps.policy.pinnedFactsTokens ?? 0, count);
  const messages = buildSummaryMessages({
    summaryPrompt: step === 'compact' ? deps.prompts.compact : deps.prompts.summarize,
    previousSummary: summary,
    pairs: toSummarize,
    pinnedFacts: pinned.facts.map(({ text }) => text),
  });
  const answer = await askSummary(step, messages, deps);
  if (answer.reason) return { status: 'failed', reason: answer.reason };
  // Сводка обрезается по границе токена (FR-48); оценка вместо точного числа не сохраняется (FR-53).
  const next = truncate(answer.summary, deps.policy.summaryLengthTokens);
  const tokens = summaryTokens(count, next);
  return {
    status: 'ok',
    summary: next,
    summaryTokens: deps.tokenizer.exact === false ? undefined : tokens,
    folded: toSummarize.length,
  };
}
