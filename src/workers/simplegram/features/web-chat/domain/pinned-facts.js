// Закреплённые факты (этап 9, docs/specs/pinned-facts.md, ADR-0011). Чистые функции: отбор блока
// фактов по бюджету, текст блока, сообщения вызова извлечения и проверка его ответа.
// Хранилище и вызов модели — в адаптере и сценарии.

import { CONTEXT_TAG, contextTokens, tagged } from './conversation-context.js';
import { validFacts } from './memory-facts.js';

export const pinnedContent = (facts) =>
  facts.length > 0
    ? tagged(CONTEXT_TAG.pinned, facts.map(({ text }) => `- ${text}`).join('\n'))
    : '';

const NO_BLOCK = Object.freeze({ facts: [], content: '', tokens: 0 });

// Блок фактов (FR-93): новейшие действующие факты целиком, пока блок с тегами и «Noted.» не больше
// бюджета; в блоке — от старых к новым. facts — действующие факты от новых к старым:
// [{ id, kind, text, tokens }], tokens — строка «- текст» (FACT_LINE_TOKENS при сохранении).
// Сумма строк — быстрая проверка, точный размер блока считает токенизатор.
export function selectPinned(facts, budgetTokens, countTokens) {
  if (budgetTokens <= 0 || facts.length === 0) return NO_BLOCK;
  const chosen = [];
  let lines = 0;
  for (const fact of facts) {
    if (lines + fact.tokens > budgetTokens) break;
    chosen.unshift(fact);
    lines += fact.tokens;
  }
  while (chosen.length > 0) {
    const content = pinnedContent(chosen);
    const tokens = contextTokens(countTokens, content);
    if (tokens <= budgetTokens) return { facts: chosen, content, tokens };
    chosen.shift();
  }
  return NO_BLOCK;
}

// Сообщения вызова извлечения (FR-96): инструкция — системным промптом, данные — JSON сообщением
// user (AI-10). facts — действующие факты [{ id, kind, text }]; номер факта — его id в хранилище.
export function buildExtractMessages({ extractPrompt, facts, pair }) {
  const data = {
    facts: facts.map(({ id, kind, text }) => ({ number: id, kind, text })),
    visitor: pair.text,
    assistant: pair.reply,
  };
  return [
    { role: 'system', content: extractPrompt },
    { role: 'user', content: JSON.stringify(data) },
  ];
}

// Ответ извлечения после проверки схемы (FR-98, FR-99): новые факты по одному, номера устаревших —
// только среди действующих. rejected — сколько фактов отброшено (вид, пустой текст, повтор).
export function checkExtraction({ facts, outdated }, activeIds) {
  const raw = Array.isArray(facts) ? facts : [];
  const accepted = validFacts(raw);
  const active = new Set(activeIds);
  const outdatedIds = [...new Set(Array.isArray(outdated) ? outdated : [])].filter((id) =>
    active.has(id),
  );
  return { facts: accepted, outdated: outdatedIds, rejected: raw.length - accepted.length };
}
