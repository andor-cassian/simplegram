// Выбор шага с порогом раннего сжатия (FR-83, FR-87, NFR-29, NFR-30, ADR-0010).
import { describe, expect, it } from 'vitest';
import {
  MEMORY_STEP,
  MEMORY_TRIGGER,
  memoryDecision,
  replyPromptTokens,
  splitForStep,
  summaryReserveTokens,
} from './conversation-context.js';
import { MEMORY_POLICY } from './memory-policy.js';

const pairs = (count, tokens) =>
  Array.from({ length: count }, (_, index) => ({ text: `q${index}`, reply: 'a', tokens }));

// Системный промпт по умолчанию (329 + 5), короткий вопрос, подгрузка по наибольшему размеру.
const parts = (window, extra = {}) => ({
  systemTokens: 334,
  summaryTokens: 0,
  questionTokens: 35,
  recallReserveTokens: 500,
  window,
  ...extra,
});

describe('memoryDecision (FR-83, FR-87)', () => {
  it('folds by the threshold while the window is under its own budget', () => {
    // 5 + 334 + 525 + 3 500 + 35 + 500 = 4 899 > 4 800 (60 % от 8 000).
    const decision = memoryDecision(parts(pairs(7, 500), { summaryTokens: 525 }));
    expect(decision).toEqual({
      step: MEMORY_STEP.fold,
      trigger: MEMORY_TRIGGER.threshold,
      fillPercent: 61,
    });
  });

  it('replies without a trigger below the threshold', () => {
    // 5 + 334 + 3 500 + 35 + 500 = 4 374.
    expect(memoryDecision(parts(pairs(7, 500)))).toEqual({
      step: MEMORY_STEP.reply,
      fillPercent: 55,
    });
  });

  it('folds by the window when the prompt is under the threshold', () => {
    const decision = memoryDecision(parts(pairs(9, 450), { recallReserveTokens: 0 }), {
      ...MEMORY_POLICY,
      compressAtPercent: 70,
    });
    expect(decision).toMatchObject({ step: MEMORY_STEP.fold, trigger: MEMORY_TRIGGER.window });
  });

  it('compacts by the budget, counting the prompt without the recall reserve', () => {
    const decision = memoryDecision(parts(pairs(2, 4000)));
    expect(decision).toMatchObject({ step: MEMORY_STEP.compact, trigger: MEMORY_TRIGGER.budget });
    // Подгрузка занимает только остаток бюджета: без неё промпт помещается — компактинга нет.
    const fits = parts(pairs(2, 3700));
    expect(replyPromptTokens({ ...fits, recallTokens: fits.recallReserveTokens })).toBeGreaterThan(
      MEMORY_POLICY.promptBudgetTokens,
    );
    expect(memoryDecision(fits).step).toBe(MEMORY_STEP.fold);
  });

  it('replies when a fold would remove nothing, even over the threshold', () => {
    expect(memoryDecision(parts(pairs(1, 4500)))).toEqual({
      step: MEMORY_STEP.reply,
      fillPercent: 67,
    });
  });

  it('rounds the fill to whole percent of the budget: 4 964 of 8 000 → 62', () => {
    const decision = memoryDecision(parts(pairs(1, 4090), { recallReserveTokens: 500 }));
    expect(replyPromptTokens(parts(pairs(1, 4090)))).toBe(4464);
    expect(decision.fillPercent).toBe(62);
  });

  it('without a threshold in the policy only the window and the budget count', () => {
    const { compressAtPercent, ...stage7 } = MEMORY_POLICY;
    expect(compressAtPercent).toBe(60);
    expect(memoryDecision(parts(pairs(7, 500), { summaryTokens: 525 }), stage7).step).toBe(
      MEMORY_STEP.reply,
    );
  });
});

// Модель разговора на 200 сообщений (NFR-29, NFR-30): длины пар по кругу, сводка растёт до
// наибольшей. Этап 7 — тот же разговор без порога и без подгрузки в выборе шага.
function simulate({ question, reply, recall }, policy, withThreshold) {
  let window = [];
  let summaryTokens = 0;
  let folds = 0;
  const overThreshold = [];
  for (let index = 0; index < 200; index += 1) {
    const questionTokens = question[index % question.length] + 5;
    const recallReserveTokens = withThreshold ? policy.recallTokens : 0;
    const current = {
      systemTokens: 334,
      summaryTokens,
      window,
      questionTokens,
      recallReserveTokens,
    };
    const { step } = memoryDecision(
      current,
      withThreshold ? policy : { ...policy, compressAtPercent: 100 },
    );
    if (step !== MEMORY_STEP.reply) {
      folds += 1;
      window = splitForStep(step, window, policy).kept;
      summaryTokens = Math.min(summaryReserveTokens(policy), summaryTokens + 200);
    }
    const prompt = replyPromptTokens({ ...current, summaryTokens, window, recallTokens: recall });
    overThreshold.push(prompt > (policy.promptBudgetTokens * policy.compressAtPercent) / 100);
    const tokens = questionTokens + reply[index % reply.length] + 10;
    window = [...window, { text: 'q', reply: 'a', tokens }];
  }
  return { folds, overShare: overThreshold.filter(Boolean).length / 200 };
}

const PROFILES = {
  short: { question: [10, 35, 60, 20], reply: [80, 250, 160, 120], recall: 300 },
  long: { question: [200, 400, 300], reply: [300, 400, 350], recall: 500 },
  worst: { question: [400], reply: [400], recall: 500 },
};

describe('long conversation model (NFR-29, NFR-30)', () => {
  it.each(Object.keys(PROFILES))('%s: the reply prompt stays under the threshold', (name) => {
    const { overShare } = simulate(PROFILES[name], MEMORY_POLICY, true);
    expect(overShare).toBeLessThanOrEqual(0.01);
  });

  it.each(Object.keys(PROFILES))('%s: at most 1.6 times as many folds as stage 7', (name) => {
    // Этап 7: окно после фолда 2 000, порога нет.
    const stage7 = { ...MEMORY_POLICY, windowAfterFoldTokens: 2000 };
    const before = simulate(PROFILES[name], stage7, false).folds;
    const after = simulate(PROFILES[name], MEMORY_POLICY, true).folds;
    expect(after).toBeLessThanOrEqual(before * 1.6);
  });
});
