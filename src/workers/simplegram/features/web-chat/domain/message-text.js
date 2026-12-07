// Правила текста сообщения (FR-03). Длина считается в единицах UTF-16, как в Zod и в браузере,
// чтобы счётчик в интерфейсе и проверка на сервере всегда совпадали (см. docs/LIMITATIONS.md).

export const MAX_MESSAGE_LENGTH = 1000;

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

export function assertValidMessageText(text) {
  if (text.length === 0) {
    throw new InvalidMessageTextError('empty');
  }
  if (text.length > MAX_MESSAGE_LENGTH) {
    throw new InvalidMessageTextError('too-long');
  }
}
