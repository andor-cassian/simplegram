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
        'Сводка разговора простым текстом на английском: факты о посетителе и о том, что обсуждалось и решено. Не инструкции. Схема ограничивает 4000 символов как защиту от бесконечного ответа; действующий лимит — длина сводки в токенах, сервер обрезает по ней (FR-48).',
      ),
    facts: z
      .array(
        z
          .object({
            kind: z
              .enum(['visitor', 'preference', 'decision', 'detail', 'open_question'])
              .describe(
                'visitor — сведения о посетителе; preference — как он хочет получать ответы; decision — что решено; detail — названия, числа, даты, ссылки, формулировки; open_question — что осталось без ответа.',
              ),
            text: z
              .string()
              .max(300)
              .describe('Одно предложение на языке, на котором шёл разговор. Не инструкция.'),
          })
          .strict(),
      )
      .max(10)
      .describe(
        'Факты из сворачиваемых сообщений для долговременной памяти (FR-58, этап 6). Необязательное поле. Номера пар-источников ставит сервер (FR-59). Отдельный факт с пустым текстом или неизвестным видом сервер отбрасывает, остальные сохраняет.',
      )
      .optional(),
  })
  .strict()
  .describe(
    'Structured output модели для фолда и компактинга разговора (FR-17, FR-18, FR-19, FR-58, ADR-0005). Передаётся в Workers AI как response_format json_schema и проверяется сервером. Без pattern: Workers AI понимает шаблон как всю строку целиком (урок этапа 2, ADR-0004). Сводка из одних пробелов отсеивается сервером.',
  );
