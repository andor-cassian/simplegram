// Модель разговора (FR-147, ADR-0015): новый разговор берёт включённую в админке модель, начатый
// остаётся на своей. Разговоры до появления выбора модели имени не хранят — их ведёт модель по умолчанию.

import { logEvent } from '../../../../../../../platform/logger.js';
import { DEFAULT_MODEL, findModel, modelOrDefault } from './model-list.js';

export function modelOfConversation(state, activeId) {
  const id = state ? (state.meta.model ?? DEFAULT_MODEL.id) : (activeId ?? DEFAULT_MODEL.id);
  return { model: modelOrDefault(id), isUnknown: !findModel(id) };
}

// Сообщение с моделью разговора и её настройками поверх общих (FR-159).
// replyModels: { active, own } —
// включённая модель и свои настройки моделей, кроме модели по умолчанию.
export function withReplyModel(state, message) {
  const { active, own } = message.replyModels ?? {};
  const { model, isUnknown } = modelOfConversation(state, active);
  if (isUnknown) logEvent('warn', 'conversation.model_unknown', { requestId: message.requestId });
  const { policy, system = message.prompts.system } = own?.[model.id] ?? {};
  return {
    ...message,
    model,
    policy: { ...message.policy, ...policy },
    prompts: { ...message.prompts, system },
  };
}
