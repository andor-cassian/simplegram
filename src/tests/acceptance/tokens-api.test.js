// Приёмочные тесты API этапа 5: лимиты памяти в токенах. Спецификация: docs/specs/tokens.md.
// Изменять только по явному запросу инженера (DEV-03). Тесты добавлены с разрешения инженера 2026-12-14.
// Этап 9 (docs/specs/pinned-facts.md): AC-52 (max_tokens сводки без фактов) и AC-54 («Noted.» не
// ответ окна) изменены с разрешения инженера 2026-12-21.
//
// Числа токенов задаются эмодзи (support/tokens.js): одно эмодзи — ровно 2 токена Llama 4.
// Пара в окне — это вопрос и ответ в JSON со служебными токенами шаблона, поэтому её размер
// чуть больше ответа; сценарии подобраны так, что результат от этой разницы не зависит.

import { env } from 'cloudflare:workers';
import { reset, runInDurableObject } from 'cloudflare:test';
import { seedStage5Conversation, sql } from './support/memory.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import summarizePrompt from '../../prompts/web-chat/all-models/summarize.md';
import compactPrompt from '../../prompts/web-chat/all-models/compact.md';
import { adminSettingsSchema } from '../../contracts/generated/simplegram.js';
import {
  modelAnswer,
  modelSummary,
  inputsOf,
  userTexts,
  isSummaryCall,
  scriptedAi,
  request,
  chat,
  numbered,
  expectProblem,
  windowAnswers,
} from './support/api.js';
import { DEFAULT_VALUES, BOUNDS, adminState, readAdmin, saveSettings } from './support/admin.js';
import { emojiTokens, RUSSIAN_SENTENCE, ENGLISH_SENTENCE, textOfLength } from './support/tokens.js';

afterEach(async () => {
  vi.restoreAllMocks();
  await reset();
});

const replyInputs = (ai) => inputsOf(ai).filter((input) => !isSummaryCall(input));
const logEvents = (spy) =>
  spy.mock.calls
    .map(([line]) => {
      try {
        return JSON.parse(line);
      } catch {
        return null;
      }
    })
    .filter(Boolean);

describe('US-12. Лимиты памяти в токенах', () => {
  it('AC-52 параметры по умолчанию и границы — в токенах, отдельного max_tokens сводки нет', async () => {
    const state = adminSettingsSchema.parse(await (await readAdmin()).json());

    expect(state.values).toEqual(DEFAULT_VALUES);
    for (const [name, { min, max }] of Object.entries(BOUNDS)) {
      expect(state.bounds[name]).toMatchObject({ min, max });
    }
    expect(state.values).not.toHaveProperty('summaryMaxTokens');
    expect(state.bounds).not.toHaveProperty('summaryMaxTokens');
  });

  it('AC-53 фолд по токенам: старшие пары уходят в сводку, пока окно не станет не больше 1 500', async () => {
    // Пара — около 910 токенов: четыре пары (~3 640) помещаются в окно 4 000, пять — нет;
    // одна пара (~910) помещается в 1 500 после фолда, две — нет (с этапа 8 окно после фолда —
    // 1 500, изменено с разрешения инженера 2026-12-17).
    const summary = 'The visitor asked five numbered questions.';
    const ai = scriptedAi({
      replies: [modelAnswer(emojiTokens(900))],
      summaries: [modelSummary(summary)],
    });
    const id = await chat(ai, numbered(1, 5));
    expect(inputsOf(ai).filter(isSummaryCall)).toHaveLength(0);
    ai.run.mockClear();

    await chat(ai, ['question 06'], id);

    expect(ai.run).toHaveBeenCalledTimes(2);
    // Сжатие идёт после ответа (FR-127, изменено с разрешения инженера 2026-12-25).
    const [, fold] = inputsOf(ai);
    expect(isSummaryCall(fold)).toBe(true);
    // Этап 9 (FR-101): сводка больше не извлекает факты, запас 700 на факты убран — изменено
    // с разрешения инженера 2026-12-21 (было + 700 с этапа 6, FR-66).
    expect(fold.max_tokens).toBe(DEFAULT_VALUES.summaryLengthTokens + 100);
    const foldText = JSON.stringify(fold.messages);
    for (const question of numbered(1, 4)) expect(foldText).toContain(question);
    expect(foldText).not.toContain('question 05');

    ai.run.mockClear();
    await chat(ai, ['question 07'], id);
    const [reply] = inputsOf(ai);
    expect(reply.messages[1].content).toContain(summary);
    expect(userTexts(reply)).toEqual(['question 05', 'question 06', 'question 07']);
  });

  it('AC-54 компактинг по токенам: промпт больше 8 000 — всё окно сворачивается в одну сводку', async () => {
    // Пара — около 4 000 токенов (ответ 4 000 символов — наибольший по схеме ответа).
    const summary = 'Compact summary of the important facts.';
    const ai = scriptedAi({
      replies: [modelAnswer(emojiTokens(4000))],
      summaries: [modelSummary(summary)],
    });
    const id = await chat(ai, ['long-1', 'long-2']);
    // Вторая пара добавилась без сжатия: единственную пару фолд не сворачивает.
    expect(inputsOf(ai).filter(isSummaryCall)).toHaveLength(0);
    ai.run.mockClear();

    await chat(ai, ['long-3'], id);

    const [, compaction] = inputsOf(ai);
    expect(isSummaryCall(compaction)).toBe(true);
    expect(compaction.messages[0].content).toBe(compactPrompt.trim());
    expect(JSON.stringify(compaction.messages)).toContain('long-1');
    expect(JSON.stringify(compaction.messages)).toContain('long-2');
    // Итог сжатия виден в следующем промпте (FR-127, изменено с разрешения инженера 2026-12-25).
    ai.run.mockClear();
    await chat(ai, ['long-4'], id);
    const [reply] = inputsOf(ai);
    expect(windowAnswers(reply)).toHaveLength(1);
    expect(userTexts(reply)).toEqual(['long-3', 'long-4']);
    expect(JSON.stringify(reply.messages)).toContain(summary);
  });

  it('AC-55 бюджет меньше системного промпта, сводки, окна и сообщения', async () => {
    const response = await saveSettings({ values: { promptBudgetTokens: 3000 } });

    const problem = await expectProblem(response, 400, 'VALIDATION_ERROR');
    expect(problem.field).toBe('values.promptBudgetTokens');
    expect((await adminState()).version).toBe(0);
  });

  it('AC-56 окно после фолда должно быть меньше окна хотя бы на 100', async () => {
    const response = await saveSettings({
      values: { windowMaxTokens: 1000, windowAfterFoldTokens: 1000 },
    });

    const problem = await expectProblem(response, 400, 'VALIDATION_ERROR');
    expect(problem.field).toBe('values.windowAfterFoldTokens');
  });

  it('AC-62 длина промптов в токенах', async () => {
    const before = await adminState();
    expect(before.promptTokens.exact).toBe(true);
    expect(before.promptTokens.summarize).toBeGreaterThan(0);

    const saved = await saveSettings({ prompts: { system: emojiTokens(100) } });

    expect(saved.status).toBe(200);
    expect((await saved.json()).promptTokens).toMatchObject({ exact: true, system: 100 });
  });

  it('AC-63 настройки этапа 4 переводятся в токены, промпты и параметры модели сохраняются', async () => {
    const settings = env.SETTINGS.get(env.SETTINGS.idFromName('global'));
    await runInDurableObject(settings, (_, state) =>
      state.storage.put({
        state: {
          version: 2,
          updatedAt: '2026-12-10T10:00:00.000Z',
          values: {
            windowMaxPairs: 6,
            foldPairs: 3,
            promptBudgetChars: 12000,
            summaryMaxChars: 2000,
            maxMessageLength: 1000,
            replyMaxTokens: 500,
            replyTemperature: 0.5,
            summaryMaxTokens: 600,
            summaryTemperature: 0.2,
            retentionDays: 3,
          },
          prompts: {
            system: 'Custom system prompt.',
            summarize: summarizePrompt.trim(),
            compact: compactPrompt.trim(),
          },
        },
        changes: [],
      }),
    );

    const state = await adminState();

    expect(state.prompts.system).toBe('Custom system prompt.');
    expect(state.values).toEqual({
      ...DEFAULT_VALUES,
      replyMaxTokens: 500,
      replyTemperature: 0.5,
      retentionDays: 3,
    });
    expect(state.version).toBe(3);
    expect(state.changes[0]).toMatchObject({ version: 3, kind: 'convertedToTokens' });
  });
});

describe('US-13. Длина сообщения в токенах', () => {
  it('AC-57 сообщение длиннее лимита в токенах отклоняется понятным текстом', async () => {
    const ai = scriptedAi();

    const response = await request(ai, { text: emojiTokens(1200) });

    const problem = await expectProblem(response, 400, 'VALIDATION_ERROR');
    expect(problem.detail).toBe(
      'Message is too long for the assistant: about 1200 tokens, the limit is 400. Please shorten it.',
    );
    expect(ai.run).not.toHaveBeenCalled();
  });

  it('AC-58 обычный текст в лимите страницы (1 200 символов) принимается', async () => {
    for (const sentence of [RUSSIAN_SENTENCE, ENGLISH_SENTENCE]) {
      const response = await request(scriptedAi(), { text: textOfLength(sentence, 1200) });
      expect(response.status).toBe(200);
    }
  });

  it('AC-61 разговор, начатый до этапа 5: пары считаются без лишних вызовов модели', async () => {
    // Как у разговора этапов 3–4: прежнее хранилище key-value, у пар и сводки нет числа токенов.
    // Подготовка изменена на этапе 6 с разрешения инженера 2026-12-15: окно теперь в таблице state.
    const id = await seedStage5Conversation(
      [
        { text: 'My name is Ann', reply: 'Nice to meet you, Ann.' },
        { text: 'I live in Berlin', reply: 'Berlin is a great city.' },
      ],
      { windowSize: 2 },
    );

    const ai = scriptedAi();
    expect((await request(ai, { text: 'What is my name?', conversationId: id })).status).toBe(200);

    expect(ai.run).toHaveBeenCalledTimes(1);
    expect(userTexts(replyInputs(ai)[0])).toEqual([
      'My name is Ann',
      'I live in Berlin',
      'What is my name?',
    ]);
    const [row] = await sql(id, "SELECT value FROM state WHERE key = 'window'");
    const window = JSON.parse(row.value);
    expect(window).toHaveLength(3);
    for (const pair of window) expect(pair.tokens).toBeGreaterThan(0);
  });
});

describe('US-14. Оценка токенов в журнале', () => {
  it('AC-59 request.completed содержит promptTokens, inputTokens и tokenizeMs, без текстов', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const secret = 'My secret question about Berlin';

    expect((await request(scriptedAi(), { text: secret })).status).toBe(200);

    const completed = logEvents(log).find(({ event }) => event === 'request.completed');
    expect(completed).toMatchObject({
      promptTokens: expect.any(Number),
      inputTokens: expect.any(Number),
      tokenizeMs: expect.any(Number),
    });
    expect(completed.promptTokens).toBeGreaterThan(0);
    expect(log.mock.calls.join('\n')).not.toContain(secret);
  });
});
