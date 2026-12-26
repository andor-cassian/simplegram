// Доступ к Durable Object настроек (ADR-0006). Привязка SETTINGS — wrangler.toml.

import { logEvent } from '../../../../../platform/logger.js';
import { defaultModels, toReplyCalls, toReplyModels } from './reply-model-settings.js';
import { DEFAULT_SETTINGS, toChatSettings } from './settings-defaults.js';

// Один объект на весь чат.
export const settingsStub = (namespace) => namespace.get(namespace.idFromName('global'));

// Настройки для сообщения чата. Если объект недоступен или сохранённое не прошло проверку,
// чат работает со значениями по умолчанию и пишет settings.fallback (FR-41, FM-015, FM-016).
// Возвращает { chat, version, settingsMs }: chat — политика, промпты, параметры вызовов и модели
// ответа со своими настройками (ADR-0015).
export async function readChatSettings(env, requestId) {
  const startedAt = Date.now();
  let effective;
  try {
    effective = await settingsStub(env.SETTINGS).getEffective();
  } catch (error) {
    logEvent('error', 'settings.fallback', {
      requestId,
      reason: 'unavailable',
      errorName: error?.name,
    });
    effective = { version: null, ...DEFAULT_SETTINGS, ...defaultModels(), fallback: false };
  }
  if (effective.fallback) {
    logEvent('error', 'settings.fallback', {
      requestId,
      reason: 'invalid',
      version: effective.version,
    });
  }
  const { modelConfig, ...chat } = toChatSettings(effective);
  return {
    chat: {
      ...chat,
      modelConfig: {
        ...modelConfig,
        replyCalls: toReplyCalls(effective, modelConfig.call.reply),
      },
      replyModels: toReplyModels(effective),
    },
    version: effective.version,
    settingsMs: Date.now() - startedAt,
  };
}
