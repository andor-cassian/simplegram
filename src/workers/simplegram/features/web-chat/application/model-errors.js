// Ошибки вызова модели. Обработчик API превращает их в ответы 503 и 502 (FR-14).

// Workers AI вернул ошибку, исчерпана суточная квота или модель не ответила вовремя.
import { InvalidMessageTextError } from '../domain/message-text.js';

export class ModelUnavailableError extends Error {
  constructor(reason, options) {
    super(`Model is unavailable: ${reason}`, options);
    this.name = 'ModelUnavailableError';
    this.reason = reason;
  }
}

// Модель ответила не по схеме src/contracts/llm/chat-reply.schema.json во всех попытках.
export class ModelBadOutputError extends Error {
  constructor(attempts) {
    super(`Model output did not match the schema in ${attempts} attempts`);
    this.name = 'ModelBadOutputError';
    this.attempts = attempts;
  }
}

// Ошибка — данными: по RPC классы ошибок теряются. Неизвестная ошибка пробрасывается дальше.
export function failureFrom(error) {
  const details = { kind: error.kind, usage: error.usage };
  if (error instanceof ModelUnavailableError) {
    return { status: 'model_unavailable', reason: error.reason, ...details };
  }
  if (error instanceof ModelBadOutputError) {
    return { status: 'bad_output', attempts: error.attempts, ...details };
  }
  if (error instanceof InvalidMessageTextError) return { status: 'invalid' };
  throw error;
}
