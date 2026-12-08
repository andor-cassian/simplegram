// Адаптер Workers AI: единственное место, где воркер вызывает модель (ADR-0004).
// Модель получает только системный промпт и текущее сообщение (FR-10, AI-10).

import systemPrompt from '../../../../../prompts/web-chat/system.md';
import chatReplyJsonSchema from '../../../../../contracts/llm/chat-reply.schema.json';
import { ModelUnavailableError } from '../application/model-errors.js';
import { MODEL_CONFIG } from './model-config.js';

// Поле $schema описывает диалект JSON Schema и модели не нужно.
const responseSchema = Object.fromEntries(
  Object.entries(chatReplyJsonSchema).filter(([key]) => key !== '$schema'),
);

function withTimeout(promise, timeoutMs) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new ModelUnavailableError('timeout')), timeoutMs);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

export function buildModelInput(text, config = MODEL_CONFIG) {
  return {
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: text },
    ],
    max_tokens: config.maxTokens,
    temperature: config.temperature,
    response_format: { type: 'json_schema', json_schema: responseSchema },
  };
}

// Возвращает функцию «спросить модель»: текст → { output, usage }.
// Любая ошибка Workers AI, включая исчерпанную квоту, и тайм-аут дают ModelUnavailableError.
export function createWorkersAiModel(ai, config = MODEL_CONFIG) {
  return async function askModel(text) {
    if (!ai) throw new ModelUnavailableError('binding_missing');
    let result;
    try {
      result = await withTimeout(
        ai.run(config.model, buildModelInput(text, config)),
        config.timeoutMs,
      );
    } catch (error) {
      if (error instanceof ModelUnavailableError) throw error;
      throw new ModelUnavailableError('error', { cause: error });
    }
    return { output: result?.response, usage: result?.usage ?? {} };
  };
}
