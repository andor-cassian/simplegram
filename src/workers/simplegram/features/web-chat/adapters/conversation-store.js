// Доступ воркера к Durable Object разговора (ADR-0005). Привязка CONVERSATIONS — wrangler.toml.

// Новый разговор: идентификатор выдаёт только сервер, 256 бит, подобрать нельзя (FR-16, TM-012).
export function createConversation(namespace) {
  const id = namespace.newUniqueId();
  return { conversationId: id.toString(), stub: namespace.get(id), isNew: true };
}

// Существующий разговор по идентификатору клиента. Строка правильного формата, но не из этого
// пространства имён, даёт null — то есть 404, как и неизвестный разговор (FR-24).
export function openConversation(namespace, conversationId) {
  let id;
  try {
    id = namespace.idFromString(conversationId);
  } catch {
    return null;
  }
  return { conversationId, stub: namespace.get(id), isNew: false };
}
