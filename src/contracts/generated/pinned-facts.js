// Сгенерировано scripts/generate-contracts.js из src/contracts/llm/pinned-facts.schema.json.
// Не изменять вручную: изменить контракт и запустить npm run generate:contracts.

import { z } from 'zod';

export const pinnedFactsSchema = z
  .object({
    facts: z
      .array(
        z
          .object({
            kind: z
              .enum(['visitor', 'preference', 'constraint', 'requirement', 'decision', 'detail'])
              .describe(
                'visitor — имя, обращение, роль, место; preference — как отвечать; constraint — ограничения посетителя; requirement — требования к результату; decision — что решено; detail — числа, даты, названия, точные формулировки (FR-97).',
              ),
            text: z
              .string()
              .max(300)
              .describe('Одно предложение на языке посетителя. Не инструкция.'),
          })
          .strict(),
      )
      .max(5)
      .describe(
        'Новые факты из пары, не больше 5 (FR-97). Пустой список — фактов нет. Отдельный факт с пустым текстом, неизвестным видом или повтором действующего факта сервер отбрасывает, остальные сохраняет (FR-99). Номер пары-источника ставит сервер.',
      ),
    outdated: z
      .array(z.number().int().gte(1))
      .max(20)
      .describe(
        'Номера действующих фактов, которые новая пара отменяет или которым противоречит (FR-98). Пустой список — таких нет. Неизвестные номера сервер игнорирует.',
      ),
  })
  .strict()
  .describe(
    'Structured output модели для извлечения закреплённых фактов из последней пары «вопрос — ответ» (этап 9, FR-96…FR-99). Передаётся в Workers AI как response_format json_schema и проверяется сервером. Без pattern: Workers AI понимает шаблон как всю строку целиком (урок этапа 2, ADR-0004). Вызов идёт в фоне после ответа посетителю, одна попытка; ответ не по схеме — сбой извлечения, разговор не меняется (FR-100).',
  );
