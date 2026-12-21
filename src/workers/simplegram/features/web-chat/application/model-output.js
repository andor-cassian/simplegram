// Разбор structured output модели — общий для сценариев ответа и извлечения фактов.

// Workers AI отдаёт structured output объектом или строкой JSON — принимаются оба вида.
export function parseOutput(output) {
  if (typeof output !== 'string') return output;
  try {
    return JSON.parse(output);
  } catch {
    return null;
  }
}
