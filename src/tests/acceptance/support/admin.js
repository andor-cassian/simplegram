// Помощники приёмочных тестов API админки (не тесты). Изменять только по явному запросу инженера (DEV-03).
//
// Хранилище настроек — настоящий Durable Object SETTINGS из локального окружения. Хранилище
// между тестами само не очищается: тестовый файл вызывает reset() из cloudflare:test после каждого теста.

import { env } from 'cloudflare:workers';
import { signedInApp as app } from '../../support/session.js';
import { API, nextIp } from './api.js';

export const ADMIN_SETTINGS = `${API}/admin/settings`;

// Значения по умолчанию и границы этапа 5 — в токенах (docs/specs/tokens.md, FR-44).
// Этап 6: recallTokens (docs/specs/long-term-memory.md, FR-65), добавлено с разрешения инженера 2026-12-15.
// Этап 7: driftWarningPercent (docs/specs/token-accuracy.md, FR-81), добавлено с разрешения инженера 2026-12-17.
// Этап 8: compressAtPercent (docs/specs/early-compression.md, FR-82), добавлено с разрешения инженера 2026-12-17.
// Этап 9: pinnedFactsTokens (docs/specs/pinned-facts.md, FR-102), добавлено с разрешения инженера 2026-12-21.
export const DEFAULT_VALUES = Object.freeze({
  promptBudgetTokens: 8000,
  windowMaxTokens: 4000,
  windowAfterFoldTokens: 1500,
  summaryLengthTokens: 500,
  maxMessageTokens: 400,
  replyMaxTokens: 400,
  replyTemperature: 0.3,
  summaryTemperature: 0.2,
  retentionDays: 7,
  recallTokens: 500,
  driftWarningPercent: 3,
  compressAtPercent: 60,
  pinnedFactsTokens: 300,
  // Этап 10 (добавлено с разрешения инженера 2026-12-22, FR-113); 1 вместо 2 — 2026-12-26, FR-144.
  historySearches: 1,
  // Спринт 12: documentTokens (docs/specs/document-answers.md, FR-259), добавлено с разрешения инженера.
  documentTokens: 1500,
});

export const BOUNDS = Object.freeze({
  promptBudgetTokens: { min: 2000, max: 12000 },
  windowMaxTokens: { min: 500, max: 8000 },
  windowAfterFoldTokens: { min: 0, max: 7900 },
  summaryLengthTokens: { min: 150, max: 1000 },
  maxMessageTokens: { min: 100, max: 600 },
  replyMaxTokens: { min: 100, max: 800 },
  replyTemperature: { min: 0, max: 1 },
  summaryTemperature: { min: 0, max: 1 },
  retentionDays: { min: 1, max: 7 },
  recallTokens: { min: 0, max: 1000 },
  driftWarningPercent: { min: 1, max: 20 },
  compressAtPercent: { min: 50, max: 70 },
  pinnedFactsTokens: { min: 0, max: 1000 },
  historySearches: { min: 0, max: 9 },
  documentTokens: { min: 0, max: 3000 },
});

export const readAdmin = () => app.request(ADMIN_SETTINGS, {}, env);

export async function adminState() {
  return (await readAdmin()).json();
}

export const publicSettings = () => app.request(`${API}/settings`, {}, env);

// PUT с явным телом: для проверок версии и формата.
export function putSettings(body, { ip = nextIp() } = {}) {
  return app.request(
    ADMIN_SETTINGS,
    {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': ip },
      body: JSON.stringify(body),
    },
    env,
  );
}

// Сохраняет изменения поверх текущего состояния с его версией.
export async function saveSettings({ values = {}, prompts = {} } = {}, options = {}) {
  const state = await adminState();
  return putSettings(
    {
      version: state.version,
      values: { ...state.values, ...values },
      prompts: { ...state.prompts, ...prompts },
    },
    options,
  );
}
