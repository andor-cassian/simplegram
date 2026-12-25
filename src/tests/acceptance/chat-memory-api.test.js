// Приёмочные тесты API памяти чата, этап 3: окно, сводка, компактинг. Спецификация: docs/specs/web-chat.md.
// Изменять только по явному запросу инженера (DEV-03).
// Тесты добавлены с разрешения инженера 2026-12-10. Этап 5 (docs/specs/tokens.md): окно и бюджет
// в токенах — AC-22, AC-23 и AC-24 переписаны с разрешения инженера 2026-12-14. Этап 9
// (docs/specs/pinned-facts.md): в AC-23 подтверждения «Noted.» не считаются ответами окна —
// с разрешения инженера 2026-12-21.

import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  MODEL_ID,
  modelAnswer,
  modelSummary,
  isSummaryCall,
  inputsOf,
  userTexts,
  scriptedAi,
  request,
  chat,
  numbered,
  expectProblem,
  windowAnswers,
} from './support/api.js';
import { emojiTokens } from './support/tokens.js';

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('US-05. Память разговора', () => {
  it('AC-21 модель получает прошлую пару перед новым вопросом', async () => {
    const ai = scriptedAi({ replies: [modelAnswer('Nice to meet you, Ann!')] });
    const id = await chat(ai, ['My name is Ann']);

    await chat(ai, ['What is my name?'], id);

    const [model, input] = ai.run.mock.calls[1];
    expect(model).toBe(MODEL_ID);
    expect(input.messages.map(({ role }) => role)).toEqual(['system', 'user', 'assistant', 'user']);
    expect(input.messages[0].content.length).toBeGreaterThan(0);
    expect(input.messages[1].content).toBe('My name is Ann');
    expect(input.messages[2].content).toContain('Nice to meet you, Ann!');
    expect(input.messages[3]).toEqual({ role: 'user', content: 'What is my name?' });
    expect(input.max_tokens).toBe(400);
    expect(input.response_format.type).toBe('json_schema');
  });

  it('AC-22 когда окно больше 4 000 токенов, старшие пары сворачиваются в сводку до 1 500', async () => {
    // Пара — около 410 токенов: девять пар помещаются в окно 4 000, десять — нет;
    // после фолда в 1 500 помещаются три пары, четыре — нет (с этапа 8 окно после фолда — 1 500,
    // изменено с разрешения инженера 2026-12-17).
    const summary = 'The visitor asked ten numbered questions.';
    const ai = scriptedAi({
      replies: [modelAnswer(emojiTokens(400))],
      summaries: [modelSummary(summary)],
    });
    const id = await chat(ai, numbered(1, 10));
    ai.run.mockClear();

    await chat(ai, ['question 11'], id);

    // Сжатие идёт после ответа (FR-127, изменено с разрешения инженера 2026-12-25).
    expect(ai.run).toHaveBeenCalledTimes(2);
    const [reply, fold] = inputsOf(ai);
    expect(isSummaryCall(reply)).toBe(false);
    expect(userTexts(reply)).toEqual(numbered(1, 11));
    expect(isSummaryCall(fold)).toBe(true);
    const foldText = JSON.stringify(fold.messages);
    for (const question of numbered(1, 7)) expect(foldText).toContain(question);
    for (const question of numbered(8, 10)) expect(foldText).not.toContain(question);

    ai.run.mockClear();
    await chat(ai, ['question 12'], id);

    expect(ai.run).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(inputsOf(ai)[0].messages)).toContain(summary);
    expect(userTexts(inputsOf(ai)[0])).toEqual([...numbered(8, 11), 'question 12']);
  });

  it('AC-23 при превышении бюджета 8 000 токенов весь контекст сжимается в одну сводку', async () => {
    // Ответ — около 4 000 токенов: двух пар хватает, чтобы промпт стал больше бюджета.
    const summary = 'Compact summary of the important facts.';
    const ai = scriptedAi({
      replies: [modelAnswer(emojiTokens(4000))],
      summaries: [modelSummary(summary)],
    });
    const longQuestion = (index) => `long-${index} question`;

    let id;
    let compactedAt = 0;
    for (let index = 1; index <= 6 && compactedAt === 0; index += 1) {
      const callsBefore = ai.run.mock.calls.length;
      id = await chat(ai, [longQuestion(index)], id);
      if (inputsOf(ai).slice(callsBefore).some(isSummaryCall)) compactedAt = index;
    }

    expect(compactedAt).toBe(3);
    // Сжатие идёт после ответа, итог виден в следующем промпте (FR-127, изменено с разрешения инженера 2026-12-25).
    const compaction = inputsOf(ai).at(-1);
    expect(isSummaryCall(compaction)).toBe(true);
    await chat(ai, ['after'], id);
    const reply = inputsOf(ai).findLast((input) => !isSummaryCall(input));
    for (let index = 1; index < compactedAt; index += 1) {
      expect(JSON.stringify(compaction.messages)).toContain(`long-${index} `);
    }
    expect(windowAnswers(reply)).toHaveLength(1);
    expect(userTexts(reply)).toEqual([longQuestion(compactedAt), 'after']);
    expect(JSON.stringify(reply.messages)).toContain(summary);
  });

  // AC-24 (503 и 502 при сбое сводки) заменён на AC-145 в background-compression-api.test.js:
  // изменено с разрешения инженера 2026-12-25.
  it('AC-33 вопрос, на который модель не ответила, не попадает в память', async () => {
    const id = await chat(scriptedAi(), ['Hello']);
    const down = { run: vi.fn().mockRejectedValue(new Error('temporarily down')) };
    await expectProblem(
      await request(down, { text: 'My name is Ann', conversationId: id }),
      503,
      'MODEL_UNAVAILABLE',
    );

    const ai = scriptedAi();
    await chat(ai, ['What is my name?'], id);

    expect(JSON.stringify(inputsOf(ai))).not.toContain('Ann');
  });
});
