// Помощники приёмочных тестов страницы админки (не тесты). Изменять только по явному запросу инженера (DEV-03).
//
// Ответы API подменяются на уровне сети (TEST-05): настройки локального сервера не меняются.

import { json, problem } from './page.js';

export const ADMIN_PATH = '/admin';
export const ADMIN_API = '**/api/v1/admin/settings';
export const PUBLIC_SETTINGS_API = '**/api/v1/settings';

const values = {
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
};
const prompts = {
  system: 'You are the simplegram assistant.',
  summarize: 'Summarize the oldest pairs.',
  compact: 'Compress everything into one summary.',
};
const bounds = {
  windowMaxPairs: { min: 2, max: 20, step: 1 },
  foldPairs: { min: 1, max: 19, step: 1 },
  promptBudgetChars: { min: 4000, max: 24000, step: 1 },
  summaryMaxChars: { min: 500, max: 2000, step: 1 },
  maxMessageLength: { min: 200, max: 2000, step: 1 },
  replyMaxTokens: { min: 100, max: 800, step: 1 },
  replyTemperature: { min: 0, max: 1, step: 0.1 },
  summaryMaxTokens: { min: 200, max: 1000, step: 1 },
  summaryTemperature: { min: 0, max: 1, step: 0.1 },
  retentionDays: { min: 1, max: 7, step: 1 },
};

export function adminState(overrides = {}) {
  return {
    version: 0,
    updatedAt: null,
    values,
    prompts,
    defaults: { values, prompts },
    bounds,
    readOnly: {
      model: '@cf/meta/llama-4-scout-17b-16e-instruct',
      attempts: 2,
      replyTimeoutSeconds: 20,
      summaryTimeoutSeconds: 15,
      browserTimeoutSeconds: 45,
      rateLimitRequests: 10,
      rateLimitPeriodSeconds: 60,
      historyMaxPairs: 100,
    },
    changes: [],
    ...overrides,
  };
}

// GET отдаёт state; PUT отвечает onSave(body) — по умолчанию сохранённым состоянием версии +1.
export async function stubAdmin(page, { state = adminState(), onSave } = {}) {
  const saved = [];
  await page.route(ADMIN_API, async (route) => {
    if (route.request().method() === 'GET') return route.fulfill(json(state));
    const body = route.request().postDataJSON();
    saved.push(body);
    if (onSave) return route.fulfill(onSave(body));
    return route.fulfill(
      json({ ...state, version: body.version + 1, values: body.values, prompts: body.prompts }),
    );
  });
  return saved;
}

export const stubAdminProblem = (status, code, extra = {}) => ({
  ...problem(status, code),
  body: JSON.stringify({ ...JSON.parse(problem(status, code).body), ...extra }),
});

export const stubPublicSettings = (page, body) =>
  page.route(PUBLIC_SETTINGS_API, (route) => route.fulfill(json(body)));

export const field = (page, label) => page.getByLabel(label, { exact: true });
export const promptGroup = (page, name) => page.getByRole('group', { name });
export const saveButton = (page) => page.getByRole('button', { name: 'Save', exact: true });
