// Модель и параметры ответа зафиксированы здесь и только здесь (AI-02, ADR-0004).
// Смена модели или параметров проверяется вручную на живом адресе: eval нет (NFR-10).

export const MODEL_CONFIG = Object.freeze({
  model: '@cf/meta/llama-4-scout-17b-16e-instruct',
  maxTokens: 400,
  temperature: 0.3,
  timeoutMs: 20_000,
  attempts: 2,
});
