// Приёмочные тесты API памяти чата, этап 3: история, удаление, срок хранения, журнал. Спецификация: docs/specs/web-chat.md.
// Изменять только по явному запросу инженера (DEV-03).
// Тесты добавлены с разрешения инженера 2026-12-10. Этап 5 (docs/specs/tokens.md): окно в токенах —
// в AC-34 окно наполняется длинными ответами, изменено с разрешения инженера 2026-12-14.
// AC-35: тайм-аут 20 с вместо 5 с по умолчанию — 101 сообщение подряд не укладывалось в 5 с при
// полном прогоне под нагрузкой (AUD-2026-010), изменено с разрешения инженера 2026-12-21.

import { env } from 'cloudflare:workers';
import { runDurableObjectAlarm, runInDurableObject } from 'cloudflare:test';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { conversationMessagesSchema } from '../../contracts/generated/simplegram.js';
import {
  DAY_MS,
  modelAnswer,
  modelSummary,
  inputsOf,
  userTexts,
  scriptedAi,
  request,
  history,
  remove,
  chat,
  numbered,
  expectProblem,
} from './support/api.js';
import { emojiTokens } from './support/tokens.js';

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('US-06. История разговора', () => {
  it('AC-25 история возвращает пары по порядку и не кэшируется', async () => {
    const ai = scriptedAi({
      replies: [modelAnswer('Nice to meet you, Ann!'), modelAnswer('Tea is a fine choice.')],
    });
    const id = await chat(ai, ['My name is Ann', 'I like tea']);

    const response = await history(id);

    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(conversationMessagesSchema.parse(await response.json())).toEqual({
      messages: [
        { text: 'My name is Ann', reply: 'Nice to meet you, Ann!' },
        { text: 'I like tea', reply: 'Tea is a fine choice.' },
      ],
      truncated: false,
      model: 'Llama 4 Scout',
    });
  });

  it('AC-26 удаление разговора: 204, затем 404, новый разговор без прежних пар', async () => {
    const id = await chat(scriptedAi(), ['My name is Ann']);

    expect((await remove(id)).status).toBe(204);
    await expectProblem(await history(id), 404, 'CONVERSATION_NOT_FOUND');
    await expectProblem(await remove(id), 404, 'CONVERSATION_NOT_FOUND');

    const ai = scriptedAi();
    const response = await request(ai, { text: 'What is my name?' });
    expect(response.status).toBe(200);
    expect((await response.json()).conversationId).not.toBe(id);
    expect(inputsOf(ai)[0].messages.map(({ role }) => role)).toEqual(['system', 'user']);
    expect(JSON.stringify(inputsOf(ai))).not.toContain('Ann');
  });

  it('AC-27 история неизвестного разговора — 404', async () => {
    const neverUsed = env.CONVERSATIONS.newUniqueId().toString();

    await expectProblem(await history(neverUsed), 404, 'CONVERSATION_NOT_FOUND');
    await expectProblem(await history('f'.repeat(64)), 404, 'CONVERSATION_NOT_FOUND');
  });

  it('AC-28 сообщение в удалённый разговор — 404 без вызова модели', async () => {
    const id = await chat(scriptedAi(), ['Hello']);
    await remove(id);
    const ai = scriptedAi();

    const response = await request(ai, { text: 'Hello again', conversationId: id });

    await expectProblem(response, 404, 'CONVERSATION_NOT_FOUND');
    expect(ai.run).not.toHaveBeenCalled();
  });

  it('AC-29 неверный формат идентификатора — 400 во всех операциях, модель не вызывается', async () => {
    const ai = scriptedAi();
    for (const badId of ['abc', 'A'.repeat(64), `${'0'.repeat(63)}g`]) {
      await expectProblem(
        await request(ai, { text: 'Hello', conversationId: badId }),
        400,
        'VALIDATION_ERROR',
      );
      await expectProblem(await history(badId), 400, 'VALIDATION_ERROR');
      await expectProblem(await remove(badId), 400, 'VALIDATION_ERROR');
    }
    expect(ai.run).not.toHaveBeenCalled();
  });

  it('AC-35 история хранит 100 последних пар и отмечает обрезку', async () => {
    const id = await chat(scriptedAi(), numbered(1, 101));

    const body = conversationMessagesSchema.parse(await (await history(id)).json());

    expect(body.truncated).toBe(true);
    expect(body.messages).toHaveLength(100);
    expect(body.messages[0].text).toBe('question 02');
    expect(body.messages.at(-1).text).toBe('question 101');
  }, 20_000);
});

describe('US-07. Бюджет, хранение и журнал', () => {
  it('AC-32 будильник удаляет разговор через 7 дней после последнего сообщения', async () => {
    const sentAt = Date.now();
    const id = await chat(scriptedAi(), ['Hello']);
    const stub = env.CONVERSATIONS.get(env.CONVERSATIONS.idFromString(id));

    const alarmAt = await runInDurableObject(stub, (_, state) => state.storage.getAlarm());
    expect(alarmAt).toBeGreaterThanOrEqual(sentAt + 7 * DAY_MS);
    expect(alarmAt).toBeLessThanOrEqual(Date.now() + 7 * DAY_MS);

    expect(await runDurableObjectAlarm(stub)).toBe(true);
    await expectProblem(await history(id), 404, 'CONVERSATION_NOT_FOUND');
  });

  it('AC-32 разговор старше 7 дней не отдаётся, даже если будильник не сработал', async () => {
    const id = await chat(scriptedAi(), ['Hello']);
    vi.useFakeTimers({ toFake: ['Date'] });

    vi.setSystemTime(Date.now() + 6 * DAY_MS);
    expect((await history(id)).status).toBe(200);

    vi.setSystemTime(Date.now() + DAY_MS + 1000);
    await expectProblem(await history(id), 404, 'CONVERSATION_NOT_FOUND');
  });

  // Сжатие идёт после ответа (FR-127, изменено с разрешения инженера 2026-12-25).
  it('AC-34 журнал содержит вызовы reply и fold без текста, сводки и идентификатора', async () => {
    const summary = 'Secret summary text that must stay out of logs.';
    // 10 пар по ~418 токенов больше окна 4 000: на 11-м вопросе — фолд.
    const id = await chat(
      scriptedAi({ replies: [modelAnswer(`Private reply text ${emojiTokens(400)}`)] }),
      numbered(1, 10),
    );
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});

    await chat(
      scriptedAi({
        replies: [modelAnswer('Private reply text')],
        summaries: [modelSummary(summary)],
      }),
      ['private question eleven'],
      id,
    );

    const lines = log.mock.calls.map(([line]) => line);
    const events = lines.map((line) => JSON.parse(line));
    const modelCalls = events.filter((event) => event.callKind);
    expect(modelCalls.map((event) => event.callKind)).toEqual(['reply', 'fold']);
    for (const call of modelCalls) {
      expect(call).toMatchObject({ outcome: 'ok' });
      expect(call.inputTokens).toBeGreaterThan(0);
      expect(call.modelMs).toBeGreaterThanOrEqual(0);
    }
    const allText = lines.join('\n');
    for (const secret of [
      'private question eleven',
      'Private reply text',
      summary,
      id,
      'question 01',
    ]) {
      expect(allText).not.toContain(secret);
    }
  });

  it('AC-36 сообщения одного разговора обрабатываются по очереди', async () => {
    const id = await chat(scriptedAi(), ['Hello']);
    let releaseFirst;
    const firstReleased = new Promise((resolve) => {
      releaseFirst = resolve;
    });
    let calls = 0;
    const ai = {
      run: vi.fn(async () => {
        calls += 1;
        if (calls === 1) await firstReleased;
        return modelAnswer(`reply ${calls}`);
      }),
    };

    const first = request(ai, { text: 'First', conversationId: id });
    await vi.waitFor(() => expect(ai.run).toHaveBeenCalledTimes(1));
    const second = request(ai, { text: 'Second', conversationId: id });
    // Пока первый вопрос не отвечен, второй не должен дойти до модели.
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(ai.run).toHaveBeenCalledTimes(1);
    releaseFirst();

    expect((await first).status).toBe(200);
    expect((await second).status).toBe(200);
    expect(userTexts(inputsOf(ai)[1])).toEqual(['Hello', 'First', 'Second']);
    const { messages } = await (await history(id)).json();
    expect(messages.map(({ text }) => text)).toEqual(['Hello', 'First', 'Second']);
  });
});
