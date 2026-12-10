import { describe, expect, it } from 'vitest';
import {
  appendChange,
  diffSettings,
  minimumPromptBudget,
  validateSettings,
} from './settings-rules.js';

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
const prompts = { system: 'System.', summarize: 'Summarize.', compact: 'Compact.' };

const check = (changes = {}) =>
  validateSettings({
    values: { ...values, ...changes.values },
    prompts: { ...prompts, ...changes.prompts },
  });

describe('validateSettings (FR-30…FR-32)', () => {
  it('accepts the defaults and trims prompts', () => {
    const result = check({ prompts: { system: '  Be brief.  ' } });

    expect(result.ok).toBe(true);
    expect(result.settings.prompts.system).toBe('Be brief.');
  });

  it.each([
    ['windowMaxPairs', 1],
    ['windowMaxPairs', 21],
    ['windowMaxPairs', 4.5],
    ['retentionDays', 8],
    ['replyTemperature', 1.1],
    ['replyTemperature', 0.35],
    ['summaryMaxTokens', '600'],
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

  it('rejects a fold portion that is not smaller than the window', () => {
    expect(check({ values: { windowMaxPairs: 4, foldPairs: 4 } })).toMatchObject({
      ok: false,
      field: 'values.foldPairs',
    });
  });

  it('rejects a budget that cannot hold system prompt, summary and message (FR-31)', () => {
    const result = check({
      values: { promptBudgetChars: 4000, maxMessageLength: 2000 },
      prompts: { system: 's'.repeat(1300) },
    });

    expect(result).toMatchObject({ ok: false, field: 'values.promptBudgetChars' });
    expect(result.detail).toContain('5500');
    expect(
      minimumPromptBudget({ summaryMaxChars: 2000, maxMessageLength: 2000 }, 's'.repeat(1300)),
    ).toBe(5500);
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
      values: { ...values, windowMaxPairs: 6 },
      prompts: { ...prompts, compact: 'New.' },
    };

    expect(diffSettings(before, after)).toEqual([
      { field: 'values.windowMaxPairs', from: 10, to: 6 },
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
