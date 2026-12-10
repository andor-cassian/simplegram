// Помощники приёмочных тестов API админки (не тесты). Изменять только по явному запросу инженера (DEV-03).
//
// Хранилище настроек — настоящий Durable Object SETTINGS из локального окружения; у каждого теста
// своё хранилище (@cloudflare/vitest-plugin), поэтому сохранённые настройки не переходят в другой тест.

import { env } from 'cloudflare:workers';
import { app } from '../../../workers/simplegram/index.js';
import { API, nextIp } from './api.js';

export const ADMIN_SETTINGS = `${API}/admin/settings`;

export const DEFAULT_VALUES = Object.freeze({
  windowMaxPairs: 10,
  foldPairs: 5,
  promptBudgetChars: 12000,
  summaryMaxChars: 2000,
  maxMessageLength: 1000,
  replyMaxTokens: 400,
  replyTemperature: 0.3,
  summaryMaxTokens: 600,
  summaryTemperature: 0.2,
  retentionDays: 7,
});

export const BOUNDS = Object.freeze({
  windowMaxPairs: { min: 2, max: 20 },
  foldPairs: { min: 1, max: 19 },
  promptBudgetChars: { min: 4000, max: 24000 },
  summaryMaxChars: { min: 500, max: 2000 },
  maxMessageLength: { min: 200, max: 2000 },
  replyMaxTokens: { min: 100, max: 800 },
  replyTemperature: { min: 0, max: 1 },
  summaryMaxTokens: { min: 200, max: 1000 },
  summaryTemperature: { min: 0, max: 1 },
  retentionDays: { min: 1, max: 7 },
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
