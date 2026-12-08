// Сценарий «ответить на сообщение»: проверить текст, спросить модель, проверить её ответ схемой.
// Ответ не по схеме повторяется, пока не кончатся попытки (FR-14, AI-12).

import { chatReplySchema } from '../../../../../contracts/generated/chat-reply.js';
import { assertValidMessageText, normalizeMessageText } from '../domain/message-text.js';
import { ModelBadOutputError } from './model-errors.js';

// Workers AI отдаёт structured output объектом или строкой JSON — принимаются оба вида.
function parseModelOutput(output) {
  let value = output;
  if (typeof output === 'string') {
    try {
      value = JSON.parse(output);
    } catch {
      return null;
    }
  }
  const parsed = chatReplySchema.safeParse(value);
  // Ответ из одних пробелов считается ответом не по схеме (FR-14).
  return parsed.success ? parsed.data.reply.trim() || null : null;
}

export async function replyToMessage(text, { askModel, attempts }) {
  const normalizedText = normalizeMessageText(text);
  assertValidMessageText(normalizedText);

  const usage = { inputTokens: 0, outputTokens: 0 };
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    const { output, usage: callUsage } = await askModel(normalizedText);
    usage.inputTokens += callUsage.prompt_tokens ?? 0;
    usage.outputTokens += callUsage.completion_tokens ?? 0;
    const reply = parseModelOutput(output);
    if (reply) return { reply, textLength: normalizedText.length, attempts: attempt, usage };
  }
  throw Object.assign(new ModelBadOutputError(attempts), { usage });
}
