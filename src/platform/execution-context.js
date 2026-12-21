// Контекст выполнения запроса Workers для фоновой работы после ответа (waitUntil).

// ExecutionContext запроса или null. Без него (вызов app.request в тестах) Hono бросает ошибку
// при обращении к c.executionCtx.
export function executionContext(c) {
  try {
    return c.executionCtx;
  } catch (error) {
    if (error instanceof Error) return null;
    throw error;
  }
}
