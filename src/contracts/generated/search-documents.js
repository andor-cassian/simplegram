// Сгенерировано scripts/generate-contracts.js из src/contracts/tools/search-documents.tool.json.
// Не изменять вручную: изменить контракт и запустить npm run generate:contracts.

import { z } from 'zod';

export const searchDocumentsInputSchema = z
  .object({
    query: z
      .string()
      .min(1)
      .max(200)
      .describe(
        'Слова для поиска. Эмбеддинг считается по всему запросу, слова для FTS5 передаются в SQL параметром (FR-251).',
      ),
  })
  .strict()
  .describe(
    'Вход инструмента (FR-256). Модель передаёт его аргументами в tool_calls. Неверный вход — результат «Invalid call: …» без поиска, шаг засчитывается в лимит.',
  );
