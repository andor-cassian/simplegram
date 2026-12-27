// Интеграционные тесты Durable Object разговора: изоляция разговоров (TM-015), отсутствие записи
// для неизвестного разговора (TM-011), журнал без идентификатора разговора (FR-27, PRV-003).
// Workers AI подменяется заглушкой (TEST-05), хранилище — настоящее из локального окружения.

import { env } from 'cloudflare:workers';
import { runInDurableObject } from 'cloudflare:test';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { signedInApp as app } from '../../../../../tests/support/session.js';

let ipCounter = 0;
const fakeAi = (reply = 'ok') => ({
  run: vi.fn(async () => ({
    response: { reply },
    usage: { prompt_tokens: 10, completion_tokens: 2 },
  })),
});

async function send(text, conversationId, ai = fakeAi()) {
  const response = await app.request(
    'http://localhost/api/v1/messages',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'CF-Connecting-IP': `192.0.2.${(ipCounter += 1)}`,
      },
      body: JSON.stringify(conversationId ? { text, conversationId } : { text }),
    },
    { ...env, AI: ai },
  );
  return response.json();
}

const stubOf = (conversationId) =>
  env.CONVERSATIONS.get(env.CONVERSATIONS.idFromString(conversationId));

afterEach(() => vi.restoreAllMocks());

describe('Conversation Durable Object', () => {
  it('keeps conversations apart: a model call sees only pairs of its own conversation', async () => {
    const ann = await send('My name is Ann');
    const bob = await send('My name is Bob');
    const ai = fakeAi();

    await send('What is my name?', bob.conversationId, ai);

    const prompt = JSON.stringify(ai.run.mock.calls[0][1].messages);
    expect(prompt).toContain('My name is Bob');
    expect(prompt).not.toContain('Ann');
    expect(ann.conversationId).not.toBe(bob.conversationId);
  });

  it('writes nothing to storage for an unknown conversation (TM-011)', async () => {
    const unknownId = env.CONVERSATIONS.newUniqueId().toString();

    await app.request(`http://localhost/api/v1/conversations/${unknownId}/messages`, {}, env);
    await send('Hello', unknownId);
    await app.request(
      `http://localhost/api/v1/conversations/${unknownId}`,
      { method: 'DELETE' },
      env,
    );

    const keys = await runInDurableObject(stubOf(unknownId), (_, state) => state.storage.list());
    expect(keys.size).toBe(0);
  });

  it('does not write the conversation id to the request log (FR-27, PRV-003)', async () => {
    const { conversationId } = await send('Hello');
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});

    await app.request(`http://localhost/api/v1/conversations/${conversationId}/messages`, {}, env);
    await app.request(
      `http://localhost/api/v1/conversations/${conversationId}`,
      { method: 'DELETE' },
      env,
    );

    const output = log.mock.calls.map(([line]) => line).join('\n');
    expect(output).toContain('/api/v1/conversations/:id/messages');
    expect(output).not.toContain(conversationId);
  });

  it('stores the normalized question and the idempotency key with the pair', async () => {
    const { conversationId } = await send('  Hello  ');

    const pairs = await runInDurableObject(stubOf(conversationId), (_, state) =>
      state.storage.sql.exec('SELECT seq, text, reply, idempotency_key FROM pairs').toArray(),
    );
    expect(pairs).toEqual([{ seq: 0, text: 'Hello', reply: 'ok', idempotency_key: null }]);
  });
});
