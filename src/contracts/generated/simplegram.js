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
  .object({ reply: z.literal('Received').describe('Фиксированный ответ системы (FR-04).') })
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
      'INTERNAL_ERROR',
    ]),
  })
  .describe('Ошибка в формате RFC 9457 (CON-05).');
