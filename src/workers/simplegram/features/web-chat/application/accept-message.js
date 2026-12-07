// Сценарий «принять сообщение». На этапе 2 здесь появится вызов модели через адаптер.

import { assertValidMessageText, normalizeMessageText } from '../domain/message-text.js';

export const SYSTEM_REPLY = 'Received';

export function acceptMessage(text) {
  const normalizedText = normalizeMessageText(text);
  assertValidMessageText(normalizedText);
  return { reply: SYSTEM_REPLY, textLength: normalizedText.length };
}
