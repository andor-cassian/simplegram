// Правила текста сообщения (FR-03). Длина считается в единицах UTF-16, как в Zod и в браузере,
// чтобы счётчик в интерфейсе и проверка на сервере всегда совпадали (см. docs/LIMITATIONS.md).
// С этапа 5 действующий лимит сообщения — в токенах (FR-49); здесь — только предел в символах.

// Предел схемы запроса (контракт): не меньше лимита страницы при наибольшем лимите в токенах.
export const MAX_MESSAGE_LENGTH = 2000;

export class InvalidMessageTextError extends Error {
  constructor(reason) {
    super(`Message text is invalid: ${reason}`);
    this.name = 'InvalidMessageTextError';
    this.reason = reason;
  }
}

export function normalizeMessageText(text) {
  return text.trim();
}

// maxLength — предел схемы или, в запасном режиме без токенизатора, лимит страницы (FR-53).
export function assertValidMessageText(text, maxLength = MAX_MESSAGE_LENGTH) {
  if (text.length === 0) {
    throw new InvalidMessageTextError('empty');
  }
  if (text.length > maxLength) {
    throw new InvalidMessageTextError('too-long');
  }
}
