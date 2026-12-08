// Ошибки вызова модели. Обработчик API превращает их в ответы 503 и 502 (FR-14).

// Workers AI вернул ошибку, исчерпана суточная квота или модель не ответила вовремя.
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
