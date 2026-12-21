// Сгенерировано scripts/generate-contracts.js из src/contracts/tools/search-history.tool.json.
// Не изменять вручную: изменить контракт и запустить npm run generate:contracts.

import { z } from 'zod';

export const searchHistoryInputSchema = z
  .object({
    query: z
      .string()
      .min(1)
      .max(200)
      .describe(
        'Слова для поиска. Сервер берёт из них слова от 3 букв без служебных, длинные — префиксом из 5 букв (FR-61, FR-108); выражение FTS5 передаётся в SQL параметром (TM-029).',
      ),
  })
  .strict()
  .describe(
    'Вход инструмента (FR-107). Модель передаёт его полем query схемы AgentStep или аргументами в tool_calls (FR-111). Неверный вход — результат «Invalid call: …» без поиска, шаг засчитывается в лимит (FR-112).',
  );
