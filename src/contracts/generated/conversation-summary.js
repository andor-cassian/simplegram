// Сгенерировано scripts/generate-contracts.js из src/contracts/llm/conversation-summary.schema.json.
// Не изменять вручную: изменить контракт и запустить npm run generate:contracts.

import { z } from 'zod';

export const conversationSummarySchema = z
  .object({
    summary: z
      .string()
      .min(1)
      .max(4000)
      .describe(
        'Сводка разговора простым текстом на английском: что обсуждалось и решено, без повтора закреплённых фактов (FR-101). Не инструкции. Схема ограничивает 4000 символов как защиту от бесконечного ответа; действующий лимит — длина сводки в токенах, сервер обрезает по ней (FR-48).',
      ),
  })
  .strict()
  .describe(
    'Structured output модели для фолда и компактинга разговора (FR-17, FR-18, FR-19, ADR-0005). Передаётся в Workers AI как response_format json_schema и проверяется сервером. Без pattern: Workers AI понимает шаблон как всю строку целиком (урок этапа 2, ADR-0004). Сводка из одних пробелов отсеивается сервером. Этап 9 (FR-101): поле facts этапа 6 убрано — факты извлекает отдельный вызов (pinned-facts.schema.json); если модель всё же вернёт лишние поля, сервер их игнорирует.',
  );
