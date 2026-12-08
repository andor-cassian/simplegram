// Сгенерировано scripts/generate-contracts.js из src/contracts/http/simplegram.openapi.yaml.
// Не изменять вручную: изменить контракт и запустить npm run generate:contracts.

import { z } from 'zod';

export const sendMessageRequestSchema = z
  .object({
    text: z
      .string()
      .regex(new RegExp('\\S'))
      .min(1)
      .max(1000)
      .describe('Текст сообщения. Пробелы по краям удаляются сервером до проверки длины.'),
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
    ]),
  })
  .describe('Ошибка в формате RFC 9457 (CON-05).');
