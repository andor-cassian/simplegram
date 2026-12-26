// Сгенерировано scripts/generate-contracts.js из src/contracts/llm/agent-step.schema.json.
// Не изменять вручную: изменить контракт и запустить npm run generate:contracts.

import { z } from 'zod';

export const agentStepSchema = z
  .object({
    action: z
      .enum(['reply', 'search_history'])
      .describe(
        'reply — ответить посетителю сейчас; search_history — сначала поискать в прежних сообщениях разговора.',
      ),
    reply: z
      .string()
      .min(1)
      .max(4000)
      .describe(
        'Ответ посетителю при action reply: на языке, выбранном по правилам системного промпта, простым текстом без Markdown, не длиннее 150 слов (FR-11).',
      )
      .optional(),
    query: z
      .string()
      .min(1)
      .max(200)
      .describe('Слова для поиска при action search_history (FR-107).')
      .optional(),
  })
  .strict()
  .describe(
    'Structured output шага агентного цикла, когда модели доступен инструмент search_history (этап 10, FR-111). Передаётся в Workers AI как response_format json_schema вместо ChatReply: проба 2026-12-21 показала, что tools вместе с response_format не вызываются. action reply — окончательный ответ, нужен непустой reply; action search_history — запрос инструмента, нужен query по входу src/contracts/tools/search-history.tool.json. Сочетание полей проверяет сервер: oneOf в Workers AI не проверен. Последний шаг без инструмента идёт по схеме ChatReply (FR-113). Без pattern (ADR-0004).',
  );
