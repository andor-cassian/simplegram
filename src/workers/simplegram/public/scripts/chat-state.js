// Состояние ленты. Меняется только явными действиями, после каждого вызывается onChange (UI-08).
// Переписка живёт только в памяти вкладки (FR-06).

export const MAX_MESSAGE_LENGTH = 1000;

export function isSendable(text) {
  const trimmed = text.trim();
  return trimmed.length > 0 && trimmed.length <= MAX_MESSAGE_LENGTH;
}

export function createChatState(onChange) {
  const messages = [];
  let nextId = 1;

  const update = (id, changes) => {
    const message = messages.find((item) => item.id === id);
    Object.assign(message, changes);
    onChange(messages);
  };

  return {
    addMessage(text) {
      const id = nextId++;
      messages.push({ id, text: text.trim(), status: 'sending', reply: null, failure: null });
      onChange(messages);
      return id;
    },
    markSending: (id) => update(id, { status: 'sending', failure: null }),
    markSent: (id, reply) => update(id, { status: 'sent', reply, failure: null }),
    markFailed: (id, reason) => update(id, { status: 'failed', failure: reason }),
    getText: (id) => messages.find((item) => item.id === id).text,
  };
}
