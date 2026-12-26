// Модель и параметры вызовов зафиксированы здесь и только здесь (AI-02, ADR-0004, ADR-0005).
// Смена модели или параметров проверяется вручную на живом адресе: eval нет (NFR-10).

import { DEFAULT_MODEL } from './models/model-list.js';

const CALL = Object.freeze({
  // Ответ посетителю (FR-04, NFR-09, NFR-11); тайм-аут 30 с — FR-134.
  reply: Object.freeze({ maxTokens: 400, temperature: 0.3, timeoutMs: 30_000 }),
  // Фолд и компактинг: сводка 500 токенов + 100 на JSON (FR-48; запас на факты этапа 6 убран
  // на этапе 9, FR-101), ниже температура — нужна точность, не стиль (FR-19). Из настроек —
  // settings-defaults.js. Тайм-аут 120 с: сжатие идёт в фоне, а медленной модели на 600 токенов
  // нужно до 90 с (FR-132, ADR-0013).
  fold: Object.freeze({ maxTokens: 600, temperature: 0.2, timeoutMs: 120_000 }),
  compact: Object.freeze({ maxTokens: 600, temperature: 0.2, timeoutMs: 120_000 }),
  // Извлечение закреплённых фактов после ответа (FR-96, FR-104): до 5 коротких фактов и номера
  // устаревших. Одна попытка: attempts к нему не применяется (FR-96).
  extract: Object.freeze({ maxTokens: 400, temperature: 0.2, timeoutMs: 15_000 }),
});

// model — модель памяти и модель ответа по умолчанию; остальные — в models/ (ADR-0015).
export const MODEL_CONFIG = Object.freeze({
  model: DEFAULT_MODEL.address,
  // Попыток на каждый вызов: ответ не по схеме повторяется один раз (FR-14, FR-19).
  attempts: 2,
  call: CALL,
});
