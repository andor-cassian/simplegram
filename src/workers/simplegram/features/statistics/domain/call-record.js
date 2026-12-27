// Правила учёта вызовов модели (docs/specs/statistics.md, FR-209…FR-211). Без HTTP и хранилища.

const DAY_MS = 24 * 60 * 60 * 1000;

export const DAILY_LIMIT_NEURONS = 10_000;
// Строки вызовов без текста хранятся 30 дней, считая сегодняшний (FR-221).
export const STATISTICS_DAYS = 30;
export const CALLS_PER_PAGE = 50;

export const utcDay = (time) => new Date(time).toISOString().slice(0, 10);
export const nextReset = (now) => (Math.floor(now / DAY_MS) + 1) * DAY_MS;
export const firstKeptDay = (now) => utcDay(now - (STATISTICS_DAYS - 1) * DAY_MS);

// Нейроны по токенам и цене за миллион; без usage расход неизвестен, а не ноль (FR-210).
export function neuronsOf({ inputTokens, outputTokens }, price) {
  if (inputTokens === null || outputTokens === null) return null;
  return (inputTokens * price.input + outputTokens * price.output) / 1_000_000;
}

export const roundNeurons = (neurons) => Math.round(neurons * 100) / 100;

export const cursorOf = ({ at, id }) => `${at}.${id}`;

export function parseCursor(cursor) {
  if (!cursor) return null;
  const [at, id] = cursor.split('.');
  return { at: Number(at), id };
}
