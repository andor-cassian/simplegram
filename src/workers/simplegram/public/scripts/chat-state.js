// Состояние ленты. Меняется только явными действиями, после каждого вызывается onChange (UI-08).
// Сама переписка хранится на сервере (FR-06); здесь — то, что показано на странице.
//
// status ленты: 'ready' — обычная лента; 'loading' — загружается история (FR-22);
// 'loadFailed' — история не загрузилась (AC-30); 'expired' — сохранённый разговор истёк (AC-27).

// Значения по умолчанию, пока не пришли действующие настройки или если они недоступны (AC-51).
// Лимит страницы — «400 токенов × 3» символов (FR-49).
export const DEFAULT_LIMITS = Object.freeze({ maxMessageLength: 1200, retentionDays: 7 });

export function isSendable(text, max = DEFAULT_LIMITS.maxMessageLength) {
  const trimmed = text.trim();
  return trimmed.length > 0 && trimmed.length <= max;
}

// createKey выдаёт Idempotency-Key сообщения: один на сообщение, тот же при Retry (CON-07).
export function createChatState(onChange, createKey = () => crypto.randomUUID()) {
  let messages = [];
  const view = { status: 'ready', truncated: false };
  // Номера не начинаются заново после New chat: ответ на сообщение прежнего разговора,
  // пришедший позже, не попадёт в новую ленту.
  let nextId = 1;

  const notify = () => onChange({ messages, ...view });
  const find = (id) => messages.find((item) => item.id === id);
  const update = (id, changes) => {
    Object.assign(find(id), changes);
    notify();
  };
  const setView = (changes) => {
    Object.assign(view, changes);
    notify();
  };

  return {
    addMessage(text) {
      const id = nextId++;
      const message = { id, text: text.trim(), status: 'sending', reply: null, failure: null };
      messages.push({ ...message, idempotencyKey: createKey() });
      notify();
      return id;
    },
    // Сохранённые пары встают перед сообщениями, отправленными во время загрузки.
    // model — название модели разговора, одно на все ответы (FR-158).
    restore(pairs, truncated, model) {
      const sent = { model, status: 'sent', failure: null };
      const restored = pairs.map(({ text, reply }) => ({ id: nextId++, text, reply, ...sent }));
      messages = [...restored, ...messages];
      setView({ status: 'ready', truncated });
    },
    reset() {
      messages = [];
      setView({ status: 'ready', truncated: false });
    },
    setStatus: (status) => setView({ status }),
    markSending: (id) => update(id, { status: 'sending', failure: null, failureDetail: undefined }),
    markSent: (id, reply, model) =>
      update(id, { status: 'sent', reply, model, failure: null, failureDetail: undefined }),
    markFailed: (id, reason, detail) =>
      update(id, { status: 'failed', failure: reason, failureDetail: detail }),
    has: (id) => find(id) !== undefined,
    getText: (id) => find(id).text,
    getKey: (id) => find(id).idempotencyKey,
    // Тексты, которые не ушли по этой причине: их нужно сохранить до повторного входа (AC-202).
    textsFailedBy: (reason) =>
      messages.filter(({ failure }) => failure === reason).map(({ text }) => text),
  };
}
