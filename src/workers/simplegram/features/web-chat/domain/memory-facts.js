// Факты долговременной памяти (FR-58, FR-59, ADR-0008; этап 9 — FR-97, FR-99, ADR-0011). Чистые
// функции: проверка фактов, которые вернул вызов извлечения, и нормализация текста для поиска повторов.
// Модель может вернуть лишнее или неверное — такие факты отбрасываются по одному, а ответ
// сводки при этом остаётся верным (FM-031).

// Виды фактов этапа 9 (FR-97). Факты этапа 6 вида open_question остаются в хранилище действующими,
// новых такого вида нет.
export const FACT_KINDS = Object.freeze([
  'visitor',
  'preference',
  'constraint',
  'requirement',
  'decision',
  'detail',
]);
// Новых фактов за один вызов извлечения (FR-97).
export const MAX_FACTS = 5;
export const MAX_FACT_LENGTH = 300;

const KINDS = new Set(FACT_KINDS);
const TRAILING_PUNCTUATION = /[\s.!?…;:,]+$/u;

// Текст для поиска повторов: нижний регистр, одиночные пробелы, без знаков в конце.
export const normalizeFact = (text) =>
  text.toLowerCase().replace(/\s+/gu, ' ').trim().replace(TRAILING_PUNCTUATION, '');

function validFact(item) {
  if (!item || typeof item !== 'object' || !KINDS.has(item.kind)) return null;
  if (typeof item.text !== 'string') return null;
  const text = item.text.replace(/\s+/gu, ' ').trim();
  if (!text || text.length > MAX_FACT_LENGTH) return null;
  const norm = normalizeFact(text);
  return norm ? { kind: item.kind, text, norm } : null;
}

// Факты из ответа модели: не больше MAX_FACTS, без повторов внутри ответа.
// Не массив — фактов нет (поле необязательное).
export function validFacts(raw) {
  if (!Array.isArray(raw)) return [];
  const seen = new Set();
  const result = [];
  for (const item of raw) {
    const fact = validFact(item);
    if (fact && !seen.has(fact.norm)) {
      seen.add(fact.norm);
      result.push(fact);
    }
    if (result.length === MAX_FACTS) break;
  }
  return result;
}
