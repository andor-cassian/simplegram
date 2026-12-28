// Обработчики настроек (docs/specs/admin.md, ADR-0006). Контракт: src/contracts/http/simplegram.openapi.yaml,
// операции getAdminSettings, updateAdminSettings, getPublicSettings, getTokenAccuracy (этап 7).
// Доступ только админу и частота сохранений проверяются в index.js (FR-187, FR-39).

import { updateSettingsRequestSchema } from '../../../../../contracts/generated/simplegram.js';
import { readJsonBody } from '../../../../../platform/json-body.js';
import { logEvent } from '../../../../../platform/logger.js';
import { createProblemResponse } from '../../../../../platform/problem.js';
import { pageMessageLength } from '../../web-chat/domain/memory-policy.js';
import { SETTINGS_BOUNDS } from '../domain/settings-rules.js';
import { summarizeAccuracy } from '../domain/token-accuracy.js';
import { DEFAULT_SETTINGS, READ_ONLY } from '../adapters/settings-defaults.js';
import { settingsStub } from '../adapters/settings-store.js';

// Шесть промптов по 3 000 знаков, у каждой модели свой System (FR-266).
const MAX_BODY_BYTES = 32_768;
const CONTRACT_DETAIL = 'Settings must match the API contract.';

function adminView(state) {
  const { version, updatedAt, values, prompts, activeModel, models, changes } = state;
  return {
    version,
    updatedAt,
    values,
    prompts,
    activeModel,
    models,
    replyModels: state.replyModels,
    promptTokens: state.promptTokens,
    defaults: DEFAULT_SETTINGS,
    bounds: SETTINGS_BOUNDS,
    readOnly: READ_ONLY,
    changes,
  };
}

function settingsUnavailable(c, error) {
  logEvent('error', 'settings.failed', { requestId: c.get('requestId'), errorName: error?.name });
  return createProblemResponse(503, 'SETTINGS_UNAVAILABLE');
}

export async function getAdminSettings(c) {
  let state;
  try {
    state = await settingsStub(c.env.SETTINGS).getState();
  } catch (error) {
    return settingsUnavailable(c, error);
  }
  c.header('Cache-Control', 'no-store');
  return c.json(adminView(state));
}

// Точность подсчёта токенов по последним ответам (FR-79, ADR-0009). Только чтение.
export async function getTokenAccuracy(c) {
  let stored;
  try {
    stored = await settingsStub(c.env.SETTINGS).getTokenAccuracy();
  } catch (error) {
    return settingsUnavailable(c, error);
  }
  c.header('Cache-Control', 'no-store');
  return c.json(summarizeAccuracy(stored, stored.driftWarningPercent));
}

async function sha256(text) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

// Журнал Workers, который из админки не стереть (TM-019): имена полей, длины и хэши промптов,
// без текста промптов и без IP-адреса (PRV-001).
async function logUpdate(c, { state, fields }) {
  const prompts = {};
  for (const { field, to: text } of fields.filter(({ field: name }) =>
    /(^|\.)prompts\./.test(name),
  )) {
    prompts[field] = { length: text.length, sha256: await sha256(text) };
  }
  logEvent('info', 'settings.updated', {
    requestId: c.get('requestId'),
    version: state.version,
    fields: fields.map(({ field }) => field),
    prompts,
  });
}

function problemForSave(result) {
  if (result.status === 'invalid') {
    return createProblemResponse(400, 'VALIDATION_ERROR', result.detail, {
      extensions: { field: result.field },
    });
  }
  return createProblemResponse(409, 'SETTINGS_CONFLICT');
}

export async function updateAdminSettings(c) {
  const { body, problem } = await readJsonBody(c, MAX_BODY_BYTES);
  if (problem) return problem;
  const parsed = updateSettingsRequestSchema.safeParse(body);
  if (!parsed.success) {
    const field = parsed.error.issues[0]?.path.join('.') || undefined;
    return createProblemResponse(400, 'VALIDATION_ERROR', CONTRACT_DETAIL, {
      extensions: { field },
    });
  }

  let result;
  try {
    result = await settingsStub(c.env.SETTINGS).save(parsed.data);
  } catch (error) {
    return settingsUnavailable(c, error);
  }
  if (result.status !== 'ok') return problemForSave(result);

  await logUpdate(c, result);
  c.header('Cache-Control', 'no-store');
  return c.json(adminView(result.state));
}

// Странице чата нужны только лимит длины и срок хранения (FR-40). Лимит страницы в символах —
// «токены × 3», страница токены не считает (FR-49). Если настройки недоступны —
// значения по умолчанию: подсказки чата важнее точности в редкий момент сбоя (AC-51).
export async function getPublicSettings(c) {
  let values = DEFAULT_SETTINGS.values;
  try {
    values = (await settingsStub(c.env.SETTINGS).getEffective()).values;
  } catch (error) {
    logEvent('error', 'settings.fallback', {
      requestId: c.get('requestId'),
      errorName: error?.name,
    });
  }
  c.header('Cache-Control', 'no-store');
  return c.json({
    maxMessageLength: pageMessageLength(values),
    maxMessageTokens: values.maxMessageTokens,
    retentionDays: values.retentionDays,
  });
}
