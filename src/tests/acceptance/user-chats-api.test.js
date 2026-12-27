// Приёмочные тесты чатов пользователей в админке. Спецификация: docs/specs/user-chats.md, US-47…US-50.
// Изменять только по явному запросу инженера (DEV-03). Добавлены с разрешения инженера 2026-12-27.

import { env } from 'cloudflare:workers';
import { reset } from 'cloudflare:test';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { conversationMessagesSchema } from '../../contracts/generated/simplegram.js';
import { app } from '../../workers/simplegram/index.js';
import { ADMIN, ANN, BOB, requestWith, signIn } from '../support/session.js';
import { API, DAY_MS, expectProblem, modelAnswer, scriptedAi } from './support/api.js';
import {
  CHATS,
  DELETE,
  UNKNOWN_USER,
  USERS,
  brokenRemoval,
  chatsOf,
  findUser,
  findUsers,
  jsonPost,
  me,
  ownHistory,
  readChat,
  search,
  send,
  startChat,
  storedPairs,
} from './support/user-chats.js';

afterEach(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  await reset();
});

describe('US-47. Поиск пользователей', () => {
  it('AC-214 находит по части имени и почты без учёта регистра', async () => {
    const admin = await signIn(ADMIN);
    await signIn({ ...BOB, name: 'Bob Sample' });
    await signIn(ANN);
    await signIn({ sub: '2003', email: 'ivan@example.com', name: 'Иван Петров' });

    for (const query of ['ANN E', 'nn@exa']) {
      const { users } = await findUsers(admin, { query });
      expect(users.map(({ email }) => email)).toEqual([ANN.email]);
    }
    expect((await findUser(admin, 'иван')).name).toBe('Иван Петров');
    expect((await findUsers(admin, { query: '%' })).users).toEqual([]);
  });

  it('AC-214 без поиска — все, сначала вошедшие позже; у себя отметка isSelf', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const ann = await signIn(ANN);
    await startChat(ann, 'One');
    await startChat(ann, 'Two');
    vi.setSystemTime(Date.now() + 1000);
    await signIn(BOB);
    vi.setSystemTime(Date.now() + 1000);
    const admin = await signIn(ADMIN);

    const { users, nextCursor } = await findUsers(admin, {});

    expect(users).toMatchObject([
      { email: ADMIN.email, isSelf: true, conversationCount: 0 },
      { email: BOB.email, name: null, isSelf: false, conversationCount: 0 },
      { email: ANN.email, name: ANN.name, isSelf: false, conversationCount: 2 },
    ]);
    expect(users[0].lastLoginAt).toBe(new Date().toISOString());
    expect(nextCursor).toBeNull();
  });

  it('AC-215 никого не найдено — пустой список', async () => {
    const admin = await signIn(ADMIN);
    expect(await findUsers(admin, { query: 'nobody' })).toEqual({ users: [], nextCursor: null });
  });

  it('AC-216 больше 50 пользователей: страницы без повторов и пропусков', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const admin = await signIn(ADMIN);
    for (let index = 0; index < 60; index += 1) {
      // По трое в одну миллисекунду: порядок не должен зависеть только от времени.
      if (index % 3 === 0) vi.setSystemTime(Date.now() + 1);
      await signIn({ sub: `u${index}`, email: `user${index}@example.com`, name: null });
    }
    const first = await findUsers(admin, { query: 'user' });
    expect(first.users).toHaveLength(50);

    vi.setSystemTime(Date.now() + 1000);
    await signIn({ sub: 'late', email: 'user-late@example.com', name: null });
    const second = await findUsers(admin, { query: 'user', cursor: first.nextCursor });

    expect(second.nextCursor).toBeNull();
    const emails = [...first.users, ...second.users].map(({ email }) => email);
    expect(emails).toHaveLength(60);
    expect(new Set(emails).size).toBe(60);
  });

  it('AC-217 неверный поиск — 400', async () => {
    const admin = await signIn(ADMIN);
    const wrong = [{ query: 'a'.repeat(101) }, { query: '' }, { cursor: 'x' }, { extra: 1 }];
    for (const body of wrong) {
      await expectProblem(await search(admin, body), 400, 'VALIDATION_ERROR');
    }
    expect((await search(admin, { query: 'я'.repeat(100) })).status).toBe(200);
    await expectProblem(await search(admin, { query: 'a'.repeat(1100) }), 413, 'PAYLOAD_TOO_LARGE');
  });

  it('AC-218 пользователь и служебный ключ — 403, гость — 401', async () => {
    const ann = await signIn(ANN);
    const id = await startChat(ann, 'Hello');
    const { id: annId } = await findUser(await signIn(ADMIN), 'ann');
    const calls = [
      [`${USERS}/search`, jsonPost({})],
      [`${USERS}/${annId}/conversations`, {}],
      [`${USERS}/${annId}`, DELETE],
      [`${CHATS}/${id}/messages`, {}],
      [`${CHATS}/${id}`, DELETE],
    ];
    for (const [url, init] of calls) {
      await expectProblem(await requestWith(ann, url, init), 403, 'FORBIDDEN');
      const headers = { ...init.headers, Authorization: 'Bearer test-check-key' };
      await expectProblem(await app.request(url, { ...init, headers }, env), 403, 'FORBIDDEN');
      await expectProblem(await app.request(url, init, env), 401, 'UNAUTHENTICATED');
    }
    expect((await ownHistory(ann, id)).status).toBe(200);
  });
});

describe('US-48. Чтение чата', () => {
  it('AC-219 список чатов и пары по порядку', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const ann = await signIn(ANN);
    const older = await startChat(ann, 'Old chat');
    vi.setSystemTime(Date.now() + 1000);
    const startedAt = new Date().toISOString();
    const newer = await startChat(
      ann,
      'My name is Ann',
      scriptedAi({ replies: [modelAnswer('Nice to meet you!')] }),
    );
    vi.setSystemTime(Date.now() + 1000);
    await send(
      ann,
      { text: 'What is my name?', conversationId: newer },
      scriptedAi({ replies: [modelAnswer('Ann.')] }),
    );
    const admin = await signIn(ADMIN);
    const { id: userId } = await findUser(admin, 'ann');

    const chats = await chatsOf(admin, userId);
    expect(chats.map(({ id }) => id)).toEqual([newer, older]);
    expect(chats[0]).toMatchObject({ startedAt, lastMessageAt: new Date().toISOString() });

    const response = await readChat(admin, newer);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(conversationMessagesSchema.parse(await response.json())).toEqual({
      messages: [
        { text: 'My name is Ann', reply: 'Nice to meet you!' },
        { text: 'What is my name?', reply: 'Ann.' },
      ],
      truncated: false,
      model: 'Llama 4 Scout',
    });
  });

  it('AC-220 чтение не продлевает срок хранения и не меняет последний чат', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const ann = await signIn(ANN);
    const first = await startChat(ann, 'First');
    vi.setSystemTime(Date.now() + 1000);
    const last = await startChat(ann, 'Last');
    vi.setSystemTime(Date.now() + 6 * DAY_MS);

    expect((await readChat(await signIn(ADMIN), first)).status).toBe(200);

    expect((await me(ann)).conversationId).toBe(last);
    vi.setSystemTime(Date.now() + DAY_MS + 1000);
    const admin = await signIn(ADMIN);
    await expectProblem(await readChat(admin, first), 404, 'CONVERSATION_NOT_FOUND');
    const { id: userId, conversationCount } = await findUser(admin, 'ann');
    expect(conversationCount).toBe(0);
    expect(await chatsOf(admin, userId)).toEqual([]);
  });

  it('AC-221 неизвестный чат и пользователь — 404, неверный формат — 400', async () => {
    const admin = await signIn(ADMIN);
    const lost = env.CONVERSATIONS.newUniqueId().toString();
    for (const id of [lost, 'a'.repeat(64)]) {
      await expectProblem(await readChat(admin, id), 404, 'CONVERSATION_NOT_FOUND');
    }
    const chats = await requestWith(admin, `${USERS}/${UNKNOWN_USER}/conversations`);
    await expectProblem(chats, 404, 'USER_NOT_FOUND');
    await expectProblem(await readChat(admin, 'short'), 400, 'VALIDATION_ERROR');
    const wrongUser = await requestWith(admin, `${USERS}/2001/conversations`);
    await expectProblem(wrongUser, 400, 'VALIDATION_ERROR');
  });
});

describe('US-49. Удаление чата', () => {
  it('AC-223, AC-225 чат удалён у всех, остальные на месте, новое сообщение — 404', async () => {
    const ann = await signIn(ANN);
    const kept = await startChat(ann, 'Keep me');
    const doomed = await startChat(ann, 'Delete me');
    const admin = await signIn(ADMIN);
    const { id: userId } = await findUser(admin, 'ann');

    expect((await requestWith(admin, `${CHATS}/${doomed}`, DELETE)).status).toBe(204);

    expect(await storedPairs(doomed)).toEqual([]);
    expect((await chatsOf(admin, userId)).map(({ id }) => id)).toEqual([kept]);
    await expectProblem(await ownHistory(ann, doomed), 404, 'CONVERSATION_NOT_FOUND');
    expect((await me(ann)).conversationId).toBe(kept);
    const ai = scriptedAi();
    const response = await send(ann, { text: 'Still here?', conversationId: doomed }, ai);
    await expectProblem(response, 404, 'CONVERSATION_NOT_FOUND');
    expect(ai.run).not.toHaveBeenCalled();
    const again = await requestWith(admin, `${CHATS}/${doomed}`, DELETE);
    await expectProblem(again, 404, 'CONVERSATION_NOT_FOUND');
  });
});

describe('US-50. Удаление пользователя', () => {
  it('AC-226 чаты, сессии, почта и имя удалены, новый вход — с пустым чатом', async () => {
    const ann = await signIn(ANN);
    const ids = [await startChat(ann, 'One'), await startChat(ann, 'Two')];
    const bob = await signIn(BOB);
    const bobsChat = await startChat(bob, 'Mine');
    const admin = await signIn(ADMIN);
    const { id: userId } = await findUser(admin, 'ann');

    expect((await requestWith(admin, `${USERS}/${userId}`, DELETE)).status).toBe(204);

    await expectProblem(await requestWith(ann, `${API}/me`), 401, 'UNAUTHENTICATED');
    for (const id of ids) expect(await storedPairs(id)).toEqual([]);
    expect((await findUsers(admin, { query: 'ann' })).users).toEqual([]);
    expect((await ownHistory(bob, bobsChat)).status).toBe(200);
    const again = await requestWith(admin, `${USERS}/${userId}`, DELETE);
    await expectProblem(again, 404, 'USER_NOT_FOUND');

    expect((await me(await signIn(ANN))).conversationId).toBeNull();
    expect((await findUser(admin, 'ann')).id).not.toBe(userId);
  });

  it('AC-227 часть чатов не удалилась: пользователь остаётся, повтор завершает', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const ann = await signIn(ANN);
    const [good, stuck] = [await startChat(ann, 'One'), await startChat(ann, 'Two')];
    const admin = await signIn(ADMIN);
    const { id: userId } = await findUser(admin, 'ann');
    const bindings = { ...env, CONVERSATIONS: brokenRemoval([stuck]) };

    const failed = await requestWith(admin, `${USERS}/${userId}`, DELETE, { bindings });

    await expectProblem(failed, 500, 'INTERNAL_ERROR');
    await expectProblem(await requestWith(ann, `${API}/me`), 401, 'UNAUTHENTICATED');
    expect(await storedPairs(good)).toEqual([]);
    expect((await chatsOf(admin, userId)).map(({ id }) => id)).toEqual([stuck]);

    expect((await requestWith(admin, `${USERS}/${userId}`, DELETE)).status).toBe(204);
    expect(await storedPairs(stuck)).toEqual([]);
  });

  it('AC-226 сообщение, на которое модель ещё отвечает, не остаётся в хранилище', async () => {
    const ann = await signIn(ANN);
    let answer;
    let id;
    const slow = scriptedAi({
      replies: [() => new Promise((resolve) => (answer = () => resolve(modelAnswer('Late'))))],
    });
    const sending = send(ann, { text: 'Hello' }, slow);
    await vi.waitFor(() => expect(answer).toBeTypeOf('function'));
    const admin = await signIn(ADMIN);
    const { id: userId } = await findUser(admin, 'ann');

    const removing = requestWith(admin, `${USERS}/${userId}`, DELETE);
    await vi.waitFor(async () => expect((await requestWith(ann, `${API}/me`)).status).toBe(401));
    answer();

    ({ conversationId: id } = await (await sending).json());
    expect((await removing).status).toBe(204);
    expect(await storedPairs(id)).toEqual([]);
  });

  it('AC-228 самого себя удалить нельзя', async () => {
    const admin = await signIn(ADMIN);
    const id = await startChat(admin, 'Mine');
    const { id: userId } = await findUser(admin, 'admin@');

    const response = await requestWith(admin, `${USERS}/${userId}`, DELETE);

    await expectProblem(response, 409, 'CANNOT_DELETE_SELF');
    expect((await ownHistory(admin, id)).status).toBe(200);
  });
});

it('AC-231 в журнале нет почты, имени, sub, текста и идентификаторов', async () => {
  const lines = [];
  for (const method of ['log', 'info', 'warn', 'error']) {
    vi.spyOn(console, method).mockImplementation((...args) => lines.push(JSON.stringify(args)));
  }
  const id = await startChat(await signIn(ANN), 'Top secret');
  const admin = await signIn(ADMIN);
  const { id: userId } = await findUser(admin, 'ann@example.com');
  await chatsOf(admin, userId);
  await readChat(admin, id);
  await requestWith(admin, `${CHATS}/${id}`, DELETE);
  await requestWith(admin, `${USERS}/${userId}`, DELETE);

  const log = lines.join('\n');
  for (const event of ['admin.chat_read', 'admin.chat_deleted', 'admin.user_deleted']) {
    expect(log).toContain(event);
  }
  for (const secret of ['ann@', 'Ann Example', ANN.sub, 'Top secret', id, userId]) {
    expect(log).not.toContain(secret);
  }
});
