// Объединение двух списков чанков по местам, RRF (FR-252, ADR-0019): оценки у поисков разные, и
// напрямую их не сравнить. Чистые функции.

// Обычное значение для RRF: первое место важнее второго, но не решает всё одно.
const RANK_OFFSET = 60;

// lists: [[id, …], …] от лучшего к худшему → id от лучшего к худшему, без повторов.
export function mergeByRank(...lists) {
  const scores = new Map();
  for (const list of lists) {
    list.forEach((id, index) => {
      scores.set(id, (scores.get(id) ?? 0) + 1 / (RANK_OFFSET + index + 1));
    });
  }
  return [...scores].sort(([, a], [, b]) => b - a).map(([id]) => id);
}

export const sortByScore = (ids, scores) =>
  [...ids].sort((a, b) => (scores.get(b) ?? 0) - (scores.get(a) ?? 0));
