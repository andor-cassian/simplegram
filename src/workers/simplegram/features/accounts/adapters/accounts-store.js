// Доступ к Durable Object учётных записей (ADR-0016). Привязка ACCOUNTS — wrangler.toml.

// Один объект на весь чат.
export const accountsStub = (namespace) => namespace.get(namespace.idFromName('global'));
