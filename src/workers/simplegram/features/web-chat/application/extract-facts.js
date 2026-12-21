// Сценарий «извлечь закреплённые факты» (этап 9, FR-96…FR-100, ADR-0011): после ответа посетителю
// один вызов модели по последней паре «вопрос — ответ» и действующим фактам. Хранилище здесь не
// трогается: сценарий возвращает новые факты и номера устаревших, сохраняет их вызывающий код.
// Исключений нет — результат данными: сбой извлечения на разговор не влияет (FR-100).

import { buildExtractMessages, checkExtraction } from '../domain/pinned-facts.js';
import { parseOutput } from './model-output.js';

export const EXTRACT_KIND = 'extract';

// Ответ по схеме pinned-facts (контракт 3.4.0) — объект со списками facts и outdated. Сами факты
// проверяются по одному (FR-99): неверный факт отбрасывается, остальные сохраняются, как на этапе 6.
const isExtraction = (data) =>
  Boolean(data) && Array.isArray(data.facts) && Array.isArray(data.outdated);

// Факт в блоке — строка «- текст» (FR-93): токены строки считаются один раз, при сохранении.
const FACT_LINE_TOKENS = 2;

// input: { facts: действующие [{ id, kind, text }], pair: { text, reply } }.
// deps: { askModel, extractPrompt, tokenizer: { count } }.
// → { status: 'ok', facts: [{ kind, text, norm, tokens }], outdated: [id], rejected, usage }
//   | { status: 'failed', reason: 'error' | 'timeout' | 'binding_missing' | 'bad_output', usage }.
export async function extractFacts({ facts, pair }, deps) {
  const messages = buildExtractMessages({ extractPrompt: deps.extractPrompt, facts, pair });
  const result = await deps.askModel({ kind: EXTRACT_KIND, messages });
  const usage = {
    inputTokens: result.usage?.prompt_tokens ?? 0,
    outputTokens: result.usage?.completion_tokens ?? 0,
  };
  if (!result.ok) return { status: 'failed', reason: result.reason, usage };
  const data = parseOutput(result.output);
  if (!isExtraction(data)) return { status: 'failed', reason: 'bad_output', usage };
  const checked = checkExtraction(
    data,
    facts.map(({ id }) => id),
  );
  return {
    status: 'ok',
    facts: checked.facts.map((fact) => ({
      ...fact,
      tokens: deps.tokenizer.count(fact.text) + FACT_LINE_TOKENS,
    })),
    outdated: checked.outdated,
    rejected: checked.rejected,
    usage,
  };
}
