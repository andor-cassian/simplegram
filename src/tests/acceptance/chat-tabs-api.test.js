// Приёмочные тесты API вкладок чатов. Спецификация: docs/specs/chat-tabs.md, US-69, US-70.
// Изменять только по явному запросу инженера (DEV-03). Добавлены с разрешения инженера.

import { env } from 'cloudflare:workers';
import { reset, runInDurableObject } from 'cloudflare:test';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { conversationTabsSchema } from '../../contracts/generated/simplegram.js';
import { app } from '../../workers/simplegram/index.js';
import { ADMIN, ANN, BOB, requestWith, signIn } from '../support/session.js';
import { API, DAY_MS, expectProblem, scriptedAi } from './support/api.js';
import { saveModel } from './support/reply-model.js';
import {
  chatsOf,
  findUser,
  freeLimiter,
  jsonPost,
  me,
  ownHistory,
  readChat,
  send,
  startChat,
} from './support/user-chats.js';

const readTabs = (cookie, bindings = env) =>
  requestWith(cookie, `${API}/conversations`, {}, { bindings });
const tabsOf = async (cookie) =>
  conversationTabsSchema.parse(await (await readTabs(cookie)).json());
const idsOf = async (cookie) => (await tabsOf(cookie)).conversations.map(({ id }) => id);
const close = (cookie, id) =>
  requestWith(cookie, `${API}/conversations/${id}/close`, { method: 'POST' });
const startChats = async (cookie, count) => {
  const ids = [];
  for (let number = 1; number <= count; number += 1) {
    ids.push(await startChat(cookie, `Chat ${number}`));
    vi.setSystemTime(Date.now() + 1000);
  }
  return ids;
};
const useClock = () => vi.useFakeTimers({ toFake: ['Date'] });
const inAccounts = (action) =>
  runInDurableObject(env.ACCOUNTS.get(env.ACCOUNTS.idFromName('global')), action);

afterEach(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  await reset();
});

describe('US-69. Чаты вкладками', () => {
  it('AC-282, AC-284 чаты по времени создания, с названием и моделью', async () => {
    useClock();
    const cookie = await signIn(ANN);
    const [first, second] = await startChats(cookie, 2);
    await send(cookie, { text: 'Later message', conversationId: first });

    expect(await tabsOf(cookie)).toEqual({
      conversations: [
        { id: first, title: 'Chat 1', model: 'Llama 4' },
        { id: second, title: 'Chat 2', model: 'Llama 4' },
      ],
      newConversationModel: 'Llama 4',
    });
    expect((await me(cookie)).conversationId).toBe(first);
  });

  it('AC-284 включили другую модель: она у нового чата, прежний на своей', async () => {
    const cookie = await signIn(ANN);
    await startChat(cookie, 'Hello');
    await saveModel({ activeModel: 'gpt-oss-20b' });

    const { conversations, newConversationModel } = await tabsOf(cookie);

    expect(conversations[0].model).toBe('Llama 4');
    expect(newConversationModel).toBe('GPT-OSS');
  });

  it('AC-287 четвёртый чат: 409, модель не вызывается, в открытые писать можно', async () => {
    useClock();
    const cookie = await signIn(ANN);
    const ids = await startChats(cookie, 3);
    const ai = scriptedAi();

    await expectProblem(await send(cookie, { text: 'Fourth' }, ai), 409, 'CHAT_LIMIT_REACHED');

    expect(ai.run).not.toHaveBeenCalled();
    expect(await idsOf(cookie)).toEqual(ids);
    expect((await send(cookie, { text: 'More', conversationId: ids[0] })).status).toBe(200);
    expect((await send(await signIn(BOB), { text: 'Hi' })).status).toBe(200);
  });

  it('AC-287 одновременные первые сообщения не обходят предел', async () => {
    const cookie = await signIn(ANN);

    const responses = await Promise.all(
      Array.from({ length: 5 }, (_, index) => send(cookie, { text: `parallel ${index}` })),
    );

    expect(responses.map(({ status }) => status).sort()).toEqual([200, 200, 200, 409, 409]);
  });

  it('AC-287 истёкший чат места не занимает', async () => {
    useClock();
    const cookie = await signIn(ANN);
    await startChats(cookie, 3);
    vi.setSystemTime(Date.now() + 7 * DAY_MS);
    const again = await signIn(ANN);

    expect((await tabsOf(again)).conversations).toEqual([]);
    expect((await send(again, { text: 'Hello' })).status).toBe(200);
  });

  it('FR-280 на проверку по служебному ключу предел не действует', async () => {
    const init = jsonPost({ text: 'Check' });
    init.headers.Authorization = 'Bearer test-check-key';
    for (let sent = 1; sent <= 4; sent += 1) {
      const bindings = { ...env, AI: scriptedAi(), MESSAGE_RATE_LIMITER: freeLimiter };
      expect((await app.request(`${API}/messages`, init, bindings)).status).toBe(200);
    }
  });

  it('AC-290 название одного чата не прочиталось: остальные видны', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    useClock();
    const cookie = await signIn(ANN);
    const [broken, whole] = await startChats(cookie, 2);
    const CONVERSATIONS = {
      idFromString: (id) => env.CONVERSATIONS.idFromString(id),
      get: (id) =>
        id.toString() === broken
          ? { getTab: () => Promise.reject(new Error('storage is down')) }
          : env.CONVERSATIONS.get(id),
    };

    const response = await readTabs(cookie, { ...env, CONVERSATIONS });

    expect((await response.json()).conversations).toEqual([
      { id: broken, title: null, model: null },
      { id: whole, title: 'Chat 2', model: 'Llama 4' },
    ]);
  });

  it('AC-299 чаты до релиза: открыты три последних, старые не возвращаются', async () => {
    useClock();
    const cookie = await signIn(ANN);
    const ids = await startChats(cookie, 3);
    await close(cookie, ids[0]);
    const { sub } = ANN;
    // Хранилище в том виде, в каком оно было до релиза: пять чатов и нет колонки closed_at.
    const old = ['1', '2'].map((digit) => digit.repeat(64));
    await inAccounts((_, state) => {
      const { sql } = state.storage;
      sql.exec('ALTER TABLE conversations DROP COLUMN closed_at');
      for (const id of old) {
        sql.exec('INSERT INTO conversations VALUES (?, ?, 1, ?)', id, sub, Date.now() - DAY_MS);
      }
    });
    await inAccounts((_, state) => state.abort()).catch(() => {});

    expect(await idsOf(cookie)).toEqual(ids);
    expect((await close(cookie, ids[2])).status).toBe(204);
    expect(await idsOf(cookie)).toEqual(ids.slice(0, 2));
  });
});

describe('US-70. Закрытие чата', () => {
  it('AC-291, AC-296 закрытый чат пользователю недоступен, место свободно', async () => {
    useClock();
    const cookie = await signIn(ANN);
    const [first, second, third] = await startChats(cookie, 3);

    expect((await close(cookie, third)).status).toBe(204);
    expect((await close(cookie, third)).status).toBe(204);

    expect(await idsOf(cookie)).toEqual([first, second]);
    expect((await me(cookie)).conversationId).toBe(second);
    const ai = scriptedAi();
    const attempts = [
      await ownHistory(cookie, third),
      await send(cookie, { text: 'Hi', conversationId: third }, ai),
      await requestWith(cookie, `${API}/conversations/${third}`, { method: 'DELETE' }),
    ];
    for (const response of attempts) await expectProblem(response, 404, 'CONVERSATION_NOT_FOUND');
    expect(ai.run).not.toHaveBeenCalled();
    expect((await send(cookie, { text: 'New one' })).status).toBe(200);
  });

  it('AC-295 админ видит закрытый чат и читает его', async () => {
    const [ann, admin] = [await signIn(ANN), await signIn(ADMIN)];
    const id = await startChat(ann, 'Secret plan');
    await close(ann, id);

    const { id: userId } = await findUser(admin, 'ann');

    expect((await chatsOf(admin, userId)).map((chat) => chat.id)).toEqual([id]);
    const { messages } = await (await readChat(admin, id)).json();
    expect(messages.map(({ text }) => text)).toEqual(['Secret plan']);
  });

  it('AC-297 чужой и несуществующий чат: 404, чужой остаётся открытым', async () => {
    const [ann, bob] = [await signIn(ANN), await signIn(BOB)];
    const id = await startChat(ann, 'Mine');

    for (const target of [id, 'f'.repeat(64)]) {
      await expectProblem(await close(bob, target), 404, 'CONVERSATION_NOT_FOUND');
    }
    await expectProblem(await close(bob, 'nonsense'), 400, 'VALIDATION_ERROR');
    expect(await idsOf(ann)).toEqual([id]);
  });

  it('FR-278 чат закрыли, пока модель отвечала: ответ виден только админу', async () => {
    const [ann, admin] = [await signIn(ANN), await signIn(ADMIN)];
    const id = await startChat(ann, 'First');
    const ai = scriptedAi();
    const run = ai.run.getMockImplementation();
    ai.run.mockImplementation(async (...args) => {
      await close(ann, id);
      return run(...args);
    });

    expect((await send(ann, { text: 'Second', conversationId: id }, ai)).status).toBe(200);

    expect(await idsOf(ann)).toEqual([]);
    expect((await (await readChat(admin, id)).json()).messages).toHaveLength(2);
  });

  it('без сессии — 401, служебному ключу — 403', async () => {
    const calls = [
      ['/conversations', {}],
      [`/conversations/${'a'.repeat(64)}/close`, { method: 'POST' }],
    ];
    for (const [path, init] of calls) {
      const url = `${API}${path}`;
      await expectProblem(await app.request(url, init, env), 401, 'UNAUTHENTICATED');
      const headers = { Authorization: 'Bearer test-check-key' };
      await expectProblem(await app.request(url, { ...init, headers }, env), 403, 'FORBIDDEN');
    }
  });
});
