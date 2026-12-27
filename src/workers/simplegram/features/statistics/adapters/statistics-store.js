// Доступ к Durable Object статистики (docs/specs/statistics.md). Привязка STATISTICS — wrangler.toml.

// Один объект на весь чат.
export const statisticsStub = (namespace) => namespace.get(namespace.idFromName('global'));
