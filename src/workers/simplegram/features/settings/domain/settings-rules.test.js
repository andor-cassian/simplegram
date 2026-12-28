import { describe, expect, it } from 'vitest';
import {
  appendChange,
  checkCompressionRoom,
  convertStage4Values,
  diffSettings,
  isStage4Values,
  minimumPromptBudget,
  promptAfterFold,
  validateSettings,
  withOptionalPrompts,
  withOptionalValues,
} from './settings-rules.js';

const values = {
  promptBudgetTokens: 8000,
  windowMaxTokens: 4000,
  windowAfterFoldTokens: 2000,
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
  historySearches: 2,
  documentTokens: 1500,
};
const prompts = {
  system: 'System.',
  summarize: 'Summarize.',
  compact: 'Compact.',
  extract: 'Extract.',
};

// Подсчёт для тестов: токен — символ.
const countChars = (text) => text.length;

const check = (changes = {}, countTokens = countChars) =>
  validateSettings(
    {
      values: { ...values, ...changes.values },
      prompts: { ...prompts, ...changes.prompts },
    },
    countTokens,
  );

describe('validateSettings (FR-30, FR-32, FR-44, FR-50)', () => {
  it('accepts the defaults and trims prompts', () => {
    const result = check({ prompts: { system: '  Be brief.  ' } });

    expect(result.ok).toBe(true);
    expect(result.settings.prompts.system).toBe('Be brief.');
  });

  it.each([
    ['windowMaxTokens', 499],
    ['windowMaxTokens', 8001],
    ['windowMaxTokens', 4000.5],
    ['promptBudgetTokens', 12001],
    ['summaryLengthTokens', 149],
    ['maxMessageTokens', 601],
    ['retentionDays', 8],
    ['replyTemperature', 1.1],
    ['replyTemperature', 0.35],
    ['maxMessageTokens', '400'],
  ])('rejects %s = %s with the field name', (name, value) => {
    expect(check({ values: { [name]: value } })).toMatchObject({
      ok: false,
      field: `values.${name}`,
    });
  });

  it('accepts temperatures on the 0.1 step despite binary rounding', () => {
    for (const temperature of [0, 0.1, 0.3, 0.7, 1]) {
      expect(check({ values: { replyTemperature: temperature } }).ok).toBe(true);
    }
  });

  it('rejects a window after fold that is not at least 100 tokens smaller than the window', () => {
    expect(check({ values: { windowMaxTokens: 1000, windowAfterFoldTokens: 901 } })).toMatchObject({
      ok: false,
      field: 'values.windowAfterFoldTokens',
    });
    expect(check({ values: { windowMaxTokens: 1000, windowAfterFoldTokens: 900 } }).ok).toBe(true);
  });

  it('rejects a budget that cannot hold system prompt, summary, window and message (FR-50)', () => {
    const result = check({
      values: { promptBudgetTokens: 3000, windowMaxTokens: 1000, windowAfterFoldTokens: 500 },
      prompts: { system: 's'.repeat(2000) },
    });

    expect(result).toMatchObject({ ok: false, field: 'values.promptBudgetTokens' });
    expect(result.detail).toContain('4500');
    expect(minimumPromptBudget(values, 2000)).toBe(2000 + 500 + 4000 + 400 + 500 + 100);
  });

  it('counts the recall block in the minimum budget (FR-65)', () => {
    const result = check({
      values: { promptBudgetTokens: 6000, recallTokens: 1000 },
      prompts: { system: 's'.repeat(265) },
    });
    expect(result).toMatchObject({ ok: false, field: 'values.promptBudgetTokens' });
    expect(
      check({
        values: { promptBudgetTokens: 6000, recallTokens: 0 },
        prompts: { system: 's'.repeat(265) },
      }).ok,
    ).toBe(true);
  });

  it('keeps recall within 0–1000 tokens (FR-65)', () => {
    expect(check({ values: { recallTokens: 1200 } })).toMatchObject({
      field: 'values.recallTokens',
    });
    expect(check({ values: { recallTokens: -1 } })).toMatchObject({ field: 'values.recallTokens' });
  });

  it('skips the budget check without a token count, keeping saved settings (FR-53)', () => {
    const tight = { values: { promptBudgetTokens: 2000 }, prompts: { system: 's'.repeat(2000) } };
    expect(check(tight).ok).toBe(false);
    expect(check(tight, null).ok).toBe(true);
  });

  it('rejects empty and too long prompts after trimming', () => {
    expect(check({ prompts: { system: '   ' } })).toMatchObject({ field: 'prompts.system' });
    expect(check({ prompts: { compact: 'c'.repeat(3001) } })).toMatchObject({
      field: 'prompts.compact',
    });
  });

  it('drops unknown values', () => {
    const result = validateSettings({ values: { ...values, extra: 1 }, prompts });

    expect(result.settings.values).toEqual(values);
  });
});

describe('change log (FR-38)', () => {
  it('lists changed values and prompts with old and new values', () => {
    const before = { values, prompts };
    const after = {
      values: { ...values, windowMaxTokens: 3000 },
      prompts: { ...prompts, compact: 'New.' },
    };

    expect(diffSettings(before, after)).toEqual([
      { field: 'values.windowMaxTokens', from: 4000, to: 3000 },
      { field: 'prompts.compact', from: 'Compact.', to: 'New.' },
    ]);
  });

  it('keeps the newest 20 entries, newest first', () => {
    let changes = [];
    for (let version = 1; version <= 21; version += 1) {
      changes = appendChange(changes, { version });
    }

    expect(changes).toHaveLength(20);
    expect(changes[0].version).toBe(21);
    expect(changes.at(-1).version).toBe(2);
  });
});

describe('settings saved before stages 6 and 7 (FR-65, FR-81)', () => {
  it('get the default recall, saved recall is kept', () => {
    const { recallTokens, driftWarningPercent, ...stage5 } = values;
    expect(withOptionalValues(stage5, values)).toEqual(values);
    expect(withOptionalValues({ ...values, recallTokens: 0 }, values).recallTokens).toBe(0);
    expect(recallTokens).toBe(500);
    expect(driftWarningPercent).toBe(3);
  });

  it('gets the default drift threshold when only it is missing (stage 6 settings)', () => {
    const { driftWarningPercent, ...stage6 } = values;
    expect(withOptionalValues({ ...stage6, recallTokens: 0 }, values)).toEqual({
      ...values,
      recallTokens: 0,
      driftWarningPercent,
    });
  });

  it('rejects a drift threshold outside 1–20 % (FR-81)', () => {
    for (const driftWarningPercent of [0, 21, 2.5]) {
      expect(
        validateSettings({ values: { ...values, driftWarningPercent }, prompts }),
      ).toMatchObject({ ok: false, field: 'values.driftWarningPercent' });
    }
  });
});

describe('early compression threshold (FR-82, FR-84)', () => {
  it('stage 7 settings get the default threshold', () => {
    const { compressAtPercent, ...stage7 } = values;
    expect(withOptionalValues(stage7, values)).toEqual(values);
    expect(compressAtPercent).toBe(60);
  });

  it('rejects a threshold outside 50–70 %', () => {
    for (const compressAtPercent of [49, 71, 55.5]) {
      expect(validateSettings({ values: { ...values, compressAtPercent }, prompts })).toMatchObject(
        {
          ok: false,
          field: 'values.compressAtPercent',
        },
      );
    }
  });

  it('accepts the defaults: the prompt after a fold stays under 60 %', () => {
    // 329 + 500 + 2 000 + 400 + 500 + 300 (факты) + 100 = 4 129 ≤ 4 800.
    expect(promptAfterFold(values, 329)).toBe(4129);
    expect(checkCompressionRoom(values, 329)).toBeNull();
  });

  it('rejects a window after fold that leaves the prompt over the threshold and names what fits', () => {
    // 329 + 500 + 3 000 + 400 + 500 + 300 + 100 = 5 129 > 4 000: помещается 3 000 − 1 129 = 1 871.
    const tight = { ...values, compressAtPercent: 50, windowAfterFoldTokens: 3000 };
    const problem = checkCompressionRoom(tight, 329);
    expect(problem).toMatchObject({ ok: false, field: 'values.windowAfterFoldTokens' });
    expect(problem.detail).toContain('at most 1871 tokens');
    expect(problem.detail).toContain('4000 tokens');
  });

  it('is not part of the read check: saved settings outside the rule stay valid (FM-047)', () => {
    const tight = { ...values, compressAtPercent: 50, windowAfterFoldTokens: 3000 };
    expect(validateSettings({ values: tight, prompts }, () => 329).ok).toBe(true);
  });
});

describe('pinned facts budget and extraction prompt (FR-94, FR-102, FR-103)', () => {
  it('settings saved before stage 9 get the default budget and prompt, saved ones are kept', () => {
    const { pinnedFactsTokens, ...stage8 } = values;
    expect(withOptionalValues(stage8, values)).toEqual(values);
    expect(withOptionalValues({ ...values, pinnedFactsTokens: 0 }, values).pinnedFactsTokens).toBe(
      0,
    );
    expect(pinnedFactsTokens).toBe(300);
    const { extract, ...stage8Prompts } = prompts;
    expect(withOptionalPrompts(stage8Prompts, prompts)).toEqual(prompts);
    expect(withOptionalPrompts({ ...prompts, extract: 'Mine.' }, prompts).extract).toBe('Mine.');
    expect(extract).toBe('Extract.');
  });

  it('rejects a budget outside 0–1000 and an empty or too long extraction prompt', () => {
    for (const pinnedFactsTokens of [-1, 1001, 1.5]) {
      expect(check({ values: { pinnedFactsTokens } })).toMatchObject({
        ok: false,
        field: 'values.pinnedFactsTokens',
      });
    }
    expect(check({ values: { pinnedFactsTokens: 0 } }).ok).toBe(true);
    for (const extract of ['  ', 'e'.repeat(3001)]) {
      expect(check({ prompts: { extract } })).toMatchObject({ field: 'prompts.extract' });
    }
  });

  it('counts the block in the compression rule but not in the minimum budget', () => {
    const withoutFacts = { ...values, pinnedFactsTokens: 0 };
    expect(minimumPromptBudget(values, 329)).toBe(minimumPromptBudget(withoutFacts, 329));
    expect(promptAfterFold(values, 329) - promptAfterFold(withoutFacts, 329)).toBe(300);
  });

  it('logs a changed budget and prompt', () => {
    const after = {
      values: { ...values, pinnedFactsTokens: 0 },
      prompts: { ...prompts, extract: 'New.' },
    };
    expect(diffSettings({ values, prompts }, after)).toEqual([
      { field: 'values.pinnedFactsTokens', from: 300, to: 0 },
      { field: 'prompts.extract', from: 'Extract.', to: 'New.' },
    ]);
  });
});

describe('stage 4 settings conversion (FR-54)', () => {
  const stage4 = {
    windowMaxPairs: 6,
    foldPairs: 3,
    promptBudgetChars: 12000,
    summaryMaxChars: 2000,
    maxMessageLength: 1000,
    replyMaxTokens: 500,
    replyTemperature: 0.5,
    summaryMaxTokens: 600,
    summaryTemperature: 0.4,
    retentionDays: 3,
  };

  it('recognizes stage 4 values by the window in pairs', () => {
    expect(isStage4Values(stage4)).toBe(true);
    expect(isStage4Values(values)).toBe(false);
  });

  it('carries over model parameters and retention, resets memory parameters to defaults', () => {
    expect(convertStage4Values(stage4, values)).toEqual({
      ...values,
      replyMaxTokens: 500,
      replyTemperature: 0.5,
      summaryTemperature: 0.4,
      retentionDays: 3,
    });
  });
});

describe('history searches per message (FR-113, FR-122)', () => {
  it('settings saved before stage 10 get 2, saved ones are kept (AC-136)', () => {
    const { historySearches, ...stage9 } = values;
    expect(historySearches).toBe(2);
    expect(withOptionalValues(stage9, values).historySearches).toBe(2);
    expect(withOptionalValues({ ...values, historySearches: 0 }, values).historySearches).toBe(0);
  });

  it('accepts 0–9 and rejects other values (AC-135)', () => {
    for (const historySearches of [0, 9]) {
      expect(check({ values: { historySearches } }).ok).toBe(true);
    }
    for (const historySearches of [-1, 10, 1.5]) {
      expect(check({ values: { historySearches } })).toMatchObject({
        ok: false,
        field: 'values.historySearches',
      });
    }
  });
});
