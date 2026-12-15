// Модель и параметры вызовов зафиксированы здесь и только здесь (AI-02, ADR-0004, ADR-0005).
// Смена модели или параметров проверяется вручную на живом адресе: eval нет (NFR-10).

const CALL = Object.freeze({
  // Ответ посетителю (FR-04, NFR-09, NFR-11).
  reply: Object.freeze({ maxTokens: 400, temperature: 0.3, timeoutMs: 20_000 }),
  // Фолд и компактинг: сводка 500 токенов + 100 на JSON + 700 на факты (FR-48, FR-66), ниже
  // температура — нужна точность, не стиль (FR-19). Из настроек — settings-defaults.js.
  fold: Object.freeze({ maxTokens: 1300, temperature: 0.2, timeoutMs: 15_000 }),
  compact: Object.freeze({ maxTokens: 1300, temperature: 0.2, timeoutMs: 15_000 }),
});

export const MODEL_CONFIG = Object.freeze({
  model: '@cf/meta/llama-4-scout-17b-16e-instruct',
  // Попыток на каждый вызов: ответ не по схеме повторяется один раз (FR-14, FR-19).
  attempts: 2,
  call: CALL,
});
