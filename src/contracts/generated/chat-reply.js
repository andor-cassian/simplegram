// Сгенерировано scripts/generate-contracts.js из src/contracts/llm/chat-reply.schema.json.
// Не изменять вручную: изменить контракт и запустить npm run generate:contracts.

import { z } from 'zod';

export const chatReplySchema = z
  .object({
    reply: z
      .string()
      .min(1)
      .max(4000)
      .describe(
        'Ответ посетителю на языке, выбранном по правилам системного промпта, простым текстом без Markdown, не длиннее 150 слов (FR-11).',
      ),
  })
  .strict()
  .describe(
    'Structured output модели для ответа в чате (ADR-0004, AI-12). Передаётся в Workers AI как response_format json_schema и проверяется сервером. Без pattern: Workers AI понимает шаблон как всю строку целиком, и \\S дал бы ответ из одного символа. Ответ из одних пробелов отсеивает сервер.',
  );
