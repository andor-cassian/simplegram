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
      .max(1000)
      .describe('Текст сообщения. Пробелы по краям удаляются сервером до проверки длины.'),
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
            text: z.string().min(1).max(1000).describe('Вопрос посетителя.'),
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

export const problemSchema = z
  .object({
    type: z.string().describe('Относительная ссылка вида /problems/<code-in-kebab-case>.'),
    title: z.string(),
    status: z.number().int(),
    detail: z.string().optional(),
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
    ]),
  })
  .describe('Ошибка в формате RFC 9457 (CON-05).');
