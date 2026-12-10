// Сгенерировано scripts/generate-contracts.js из src/contracts/http/simplegram.openapi.yaml.
// Не изменять вручную: изменить контракт и запустить npm run generate:contracts.

import { z } from 'zod';

export const conversationIdSchema = z
  .string()
  .regex(new RegExp('^[0-9a-f]{64}$'))
  .describe('Идентификатор разговора — 64 шестнадцатеричных символа в нижнем регистре (FR-16).');

export const idempotencyKeySchema = z
  .string()
  .regex(new RegExp('^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'))
  .describe('UUID в каноническом виде, нижний регистр.');

export const sendMessageRequestSchema = z
  .object({
    text: z
      .string()
      .regex(new RegExp('\\S'))
      .min(1)
      .max(2000)
      .describe(
        'Текст сообщения. Пробелы по краям удаляются сервером до проверки длины.\nВерхняя граница 2000; действующий лимит — `maxMessageLength` из настроек (FR-40).\n',
      ),
    conversationId: z
      .string()
      .regex(new RegExp('^[0-9a-f]{64}$'))
      .describe(
        'Разговор, в который отправляется сообщение. Нет поля — сервер создаёт новый разговор.',
      )
      .optional(),
  })
  .strict();

export const sendMessageResponseSchema = z
  .object({
    reply: z
      .string()
      .min(1)
      .max(4000)
      .describe(
        'Ответ модели простым текстом (FR-04, FR-11). Клиент выводит его только как текст (FR-05).',
      ),
    conversationId: z
      .string()
      .regex(new RegExp('^[0-9a-f]{64}$'))
      .describe(
        'Разговор, в котором сохранена пара; клиент запоминает его для следующих сообщений.',
      ),
  })
  .strict();

export const conversationMessagesSchema = z
  .object({
    messages: z
      .array(
        z
          .object({
            text: z.string().min(1).max(2000).describe('Вопрос посетителя.'),
            reply: z
              .string()
              .min(1)
              .max(4000)
              .describe('Ответ модели. Клиент выводит его только как текст (FR-05).'),
          })
          .strict(),
      )
      .max(100)
      .describe('Пары «вопрос — ответ» от старых к новым.'),
    truncated: z
      .boolean()
      .describe('true, если более старые пары удалены из истории и не показываются (NFR-12).'),
  })
  .strict();

export const publicSettingsSchema = z
  .object({
    maxMessageLength: z
      .number()
      .int()
      .gte(200)
      .lte(2000)
      .describe('Действующий лимит длины сообщения посетителя, символов (FR-40).'),
    retentionDays: z
      .number()
      .int()
      .gte(1)
      .lte(7)
      .describe('Сколько дней хранится разговор после последнего сообщения (FR-40).'),
  })
  .strict();

export const settingsValuesSchema = z
  .object({
    windowMaxPairs: z.number().int().gte(2).lte(20).describe('Окно, пар.'),
    foldPairs: z.number().int().gte(1).lte(19).describe('Порция фолда, пар; меньше окна.'),
    promptBudgetChars: z
      .number()
      .int()
      .gte(4000)
      .lte(24000)
      .describe('Бюджет промпта ответа, символов (FR-31).'),
    summaryMaxChars: z.number().int().gte(500).lte(2000).describe('Длина сводки, символов.'),
    maxMessageLength: z
      .number()
      .int()
      .gte(200)
      .lte(2000)
      .describe('Длина сообщения посетителя, символов.'),
    replyMaxTokens: z.number().int().gte(100).lte(800).describe('max_tokens ответа.'),
    replyTemperature: z.number().gte(0).lte(1).describe('temperature ответа, шаг 0,1.'),
    summaryMaxTokens: z
      .number()
      .int()
      .gte(200)
      .lte(1000)
      .describe('max_tokens фолда и компактинга.'),
    summaryTemperature: z
      .number()
      .gte(0)
      .lte(1)
      .describe('temperature фолда и компактинга, шаг 0,1.'),
    retentionDays: z.number().int().gte(1).lte(7).describe('Срок хранения разговора, дней.'),
  })
  .strict()
  .describe('Изменяемые параметры (FR-30). Границы повторены в `AdminSettings.bounds`.');

export const promptsSchema = z
  .object({
    system: z.string().min(1).max(3000).describe('Системный промпт ответа.'),
    summarize: z.string().min(1).max(3000).describe('Промпт фолда.'),
    compact: z.string().min(1).max(3000).describe('Промпт компактинга.'),
  })
  .strict()
  .describe('Тексты промптов (FR-32). Пробелы по краям удаляются сервером до проверки длины.');

export const updateSettingsRequestSchema = z
  .object({
    version: z
      .number()
      .int()
      .gte(0)
      .describe('Версия, которую клиент получил в последнем ответе (FR-35).'),
    values: z
      .object({
        windowMaxPairs: z.number().int().gte(2).lte(20).describe('Окно, пар.'),
        foldPairs: z.number().int().gte(1).lte(19).describe('Порция фолда, пар; меньше окна.'),
        promptBudgetChars: z
          .number()
          .int()
          .gte(4000)
          .lte(24000)
          .describe('Бюджет промпта ответа, символов (FR-31).'),
        summaryMaxChars: z.number().int().gte(500).lte(2000).describe('Длина сводки, символов.'),
        maxMessageLength: z
          .number()
          .int()
          .gte(200)
          .lte(2000)
          .describe('Длина сообщения посетителя, символов.'),
        replyMaxTokens: z.number().int().gte(100).lte(800).describe('max_tokens ответа.'),
        replyTemperature: z.number().gte(0).lte(1).describe('temperature ответа, шаг 0,1.'),
        summaryMaxTokens: z
          .number()
          .int()
          .gte(200)
          .lte(1000)
          .describe('max_tokens фолда и компактинга.'),
        summaryTemperature: z
          .number()
          .gte(0)
          .lte(1)
          .describe('temperature фолда и компактинга, шаг 0,1.'),
        retentionDays: z.number().int().gte(1).lte(7).describe('Срок хранения разговора, дней.'),
      })
      .strict()
      .describe('Изменяемые параметры (FR-30). Границы повторены в `AdminSettings.bounds`.'),
    prompts: z
      .object({
        system: z.string().min(1).max(3000).describe('Системный промпт ответа.'),
        summarize: z.string().min(1).max(3000).describe('Промпт фолда.'),
        compact: z.string().min(1).max(3000).describe('Промпт компактинга.'),
      })
      .strict()
      .describe('Тексты промптов (FR-32). Пробелы по краям удаляются сервером до проверки длины.'),
  })
  .strict();

export const adminSettingsSchema = z
  .object({
    version: z
      .number()
      .int()
      .gte(0)
      .describe('Номер версии настроек; 0 — ещё не сохранялись, действуют значения по умолчанию.'),
    updatedAt: z
      .union([
        z
          .string()
          .datetime({ offset: true })
          .describe('Время последнего сохранения; null, если не сохранялись.'),
        z.null().describe('Время последнего сохранения; null, если не сохранялись.'),
      ])
      .describe('Время последнего сохранения; null, если не сохранялись.'),
    values: z
      .object({
        windowMaxPairs: z.number().int().gte(2).lte(20).describe('Окно, пар.'),
        foldPairs: z.number().int().gte(1).lte(19).describe('Порция фолда, пар; меньше окна.'),
        promptBudgetChars: z
          .number()
          .int()
          .gte(4000)
          .lte(24000)
          .describe('Бюджет промпта ответа, символов (FR-31).'),
        summaryMaxChars: z.number().int().gte(500).lte(2000).describe('Длина сводки, символов.'),
        maxMessageLength: z
          .number()
          .int()
          .gte(200)
          .lte(2000)
          .describe('Длина сообщения посетителя, символов.'),
        replyMaxTokens: z.number().int().gte(100).lte(800).describe('max_tokens ответа.'),
        replyTemperature: z.number().gte(0).lte(1).describe('temperature ответа, шаг 0,1.'),
        summaryMaxTokens: z
          .number()
          .int()
          .gte(200)
          .lte(1000)
          .describe('max_tokens фолда и компактинга.'),
        summaryTemperature: z
          .number()
          .gte(0)
          .lte(1)
          .describe('temperature фолда и компактинга, шаг 0,1.'),
        retentionDays: z.number().int().gte(1).lte(7).describe('Срок хранения разговора, дней.'),
      })
      .strict()
      .describe('Изменяемые параметры (FR-30). Границы повторены в `AdminSettings.bounds`.'),
    prompts: z
      .object({
        system: z.string().min(1).max(3000).describe('Системный промпт ответа.'),
        summarize: z.string().min(1).max(3000).describe('Промпт фолда.'),
        compact: z.string().min(1).max(3000).describe('Промпт компактинга.'),
      })
      .strict()
      .describe('Тексты промптов (FR-32). Пробелы по краям удаляются сервером до проверки длины.'),
    defaults: z
      .object({
        values: z
          .object({
            windowMaxPairs: z.number().int().gte(2).lte(20).describe('Окно, пар.'),
            foldPairs: z.number().int().gte(1).lte(19).describe('Порция фолда, пар; меньше окна.'),
            promptBudgetChars: z
              .number()
              .int()
              .gte(4000)
              .lte(24000)
              .describe('Бюджет промпта ответа, символов (FR-31).'),
            summaryMaxChars: z
              .number()
              .int()
              .gte(500)
              .lte(2000)
              .describe('Длина сводки, символов.'),
            maxMessageLength: z
              .number()
              .int()
              .gte(200)
              .lte(2000)
              .describe('Длина сообщения посетителя, символов.'),
            replyMaxTokens: z.number().int().gte(100).lte(800).describe('max_tokens ответа.'),
            replyTemperature: z.number().gte(0).lte(1).describe('temperature ответа, шаг 0,1.'),
            summaryMaxTokens: z
              .number()
              .int()
              .gte(200)
              .lte(1000)
              .describe('max_tokens фолда и компактинга.'),
            summaryTemperature: z
              .number()
              .gte(0)
              .lte(1)
              .describe('temperature фолда и компактинга, шаг 0,1.'),
            retentionDays: z
              .number()
              .int()
              .gte(1)
              .lte(7)
              .describe('Срок хранения разговора, дней.'),
          })
          .strict()
          .describe('Изменяемые параметры (FR-30). Границы повторены в `AdminSettings.bounds`.'),
        prompts: z
          .object({
            system: z.string().min(1).max(3000).describe('Системный промпт ответа.'),
            summarize: z.string().min(1).max(3000).describe('Промпт фолда.'),
            compact: z.string().min(1).max(3000).describe('Промпт компактинга.'),
          })
          .strict()
          .describe(
            'Тексты промптов (FR-32). Пробелы по краям удаляются сервером до проверки длины.',
          ),
      })
      .strict()
      .describe('Значения по умолчанию; промпты — файлы src/prompts/web-chat/ (FR-32).'),
    bounds: z
      .record(z.string(), z.object({ min: z.number(), max: z.number(), step: z.number() }).strict())
      .describe('Границы каждого параметра по имени из `SettingsValues`, для подсказок у полей.'),
    readOnly: z
      .object({
        model: z.string(),
        attempts: z.number().int(),
        replyTimeoutSeconds: z.number().int(),
        summaryTimeoutSeconds: z.number().int(),
        browserTimeoutSeconds: z.number().int(),
        rateLimitRequests: z.number().int(),
        rateLimitPeriodSeconds: z.number().int(),
        historyMaxPairs: z.number().int(),
      })
      .strict()
      .describe('Параметры только для чтения (FR-33).'),
    changes: z
      .array(
        z
          .object({
            version: z.number().int().gte(1),
            changedAt: z.string().datetime({ offset: true }),
            fields: z
              .array(
                z
                  .object({
                    field: z.string(),
                    from: z.union([z.number(), z.string()]),
                    to: z.union([z.number(), z.string()]),
                  })
                  .strict(),
              )
              .describe('Изменённые поля, например `values.windowMaxPairs` или `prompts.system`.'),
          })
          .strict(),
      )
      .max(20)
      .describe(
        'Журнал изменений, новые записи первыми (FR-38). Без IP-адреса и сведений о том, кто сохранил.',
      ),
  })
  .strict();

export const problemSchema = z
  .object({
    type: z.string().describe('Относительная ссылка вида /problems/<code-in-kebab-case>.'),
    title: z.string(),
    status: z.number().int(),
    detail: z.string().optional(),
    field: z
      .string()
      .describe('Для VALIDATION_ERROR операции updateAdminSettings — первое неверное поле.')
      .optional(),
    code: z.enum([
      'INVALID_JSON',
      'VALIDATION_ERROR',
      'PAYLOAD_TOO_LARGE',
      'UNSUPPORTED_MEDIA_TYPE',
      'RATE_LIMITED',
      'INTERNAL_ERROR',
      'MODEL_BAD_OUTPUT',
      'MODEL_UNAVAILABLE',
      'CONVERSATION_NOT_FOUND',
      'SETTINGS_CONFLICT',
      'SETTINGS_UNAVAILABLE',
    ]),
  })
  .describe('Ошибка в формате RFC 9457 (CON-05).');
