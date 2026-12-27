import { env } from 'cloudflare:workers';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { signedInApp as app } from '../../../../../tests/support/session.js';
import { MAX_BODY_BYTES } from './send-message.js';
import {
  problemSchema,
  sendMessageResponseSchema,
} from '../../../../../contracts/generated/simplegram.js';

const URL = 'http://localhost/api/v1/messages';
const MODEL_REPLY = 'Hello from the model';
const JSON_HEADERS = { 'Content-Type': 'application/json' };
let ipCounter = 0;

// Workers AI подменяется заглушкой (TEST-05); у каждого запроса свой IP, чтобы не упираться в лимит.
const fakeAi = () => ({
  run: vi.fn(async () => ({
    response: { reply: MODEL_REPLY },
    usage: { prompt_tokens: 120, completion_tokens: 9 },
  })),
});

const post = (body, headers = JSON_HEADERS, ai = fakeAi()) =>
  app.request(
    URL,
    {
      method: 'POST',
      headers: { ...headers, 'CF-Connecting-IP': `198.51.100.${(ipCounter += 1)}` },
      body,
    },
    { ...env, AI: ai },
  );

const postJson = (value) => post(JSON.stringify(value));

async function expectProblem(response, status, code) {
  expect(response.status).toBe(status);
  expect(response.headers.get('Content-Type')).toBe('application/problem+json');
  const problem = problemSchema.parse(await response.json());
  expect(problem.code).toBe(code);
  expect(problem.status).toBe(status);
  return problem;
}

afterEach(() => vi.restoreAllMocks());

describe('POST /api/v1/messages', () => {
  it('replies with the model answer, matching the contract', async () => {
    const response = await postJson({ text: 'Hello' });
    expect(response.status).toBe(200);
    expect(sendMessageResponseSchema.parse(await response.json())).toMatchObject({
      reply: MODEL_REPLY,
    });
    expect(response.headers.get('X-Request-Id')).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('sends the trimmed text of 2000 characters within the token limit to the model', async () => {
    const ai = fakeAi();
    // 2 000 букв «a» — 125 токенов, в лимите 400 (FR-49).
    const body = JSON.stringify({ text: `  ${'a'.repeat(2000)}  ` });
    const response = await post(body, JSON_HEADERS, ai);
    expect(response.status).toBe(200);
    expect(ai.run.mock.calls[0][1].messages[1].content).toBe('a'.repeat(2000));
  });

  it('rejects a message over the token limit with the count, without calling the model', async () => {
    const ai = fakeAi();
    const response = await post(JSON.stringify({ text: '😀'.repeat(250) }), JSON_HEADERS, ai);
    const problem = await expectProblem(response, 400, 'VALIDATION_ERROR');
    expect(problem.detail).toBe(
      'Message is too long for the assistant: about 500 tokens, the limit is 400. Please shorten it.',
    );
    expect(ai.run).not.toHaveBeenCalled();
  });

  it('does not call the model for an invalid message', async () => {
    const ai = fakeAi();
    await post(JSON.stringify({ text: '' }), JSON_HEADERS, ai);
    expect(ai.run).not.toHaveBeenCalled();
  });

  it('returns 503 when the AI binding is missing', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await expectProblem(
      await post(JSON.stringify({ text: 'Hi' }), JSON_HEADERS, null),
      503,
      'MODEL_UNAVAILABLE',
    );
  });

  it.each([
    ['empty text', { text: '' }],
    ['whitespace only', { text: ' \n\t ' }],
    ['2001 characters', { text: 'a'.repeat(2001) }],
    ['missing text', {}],
    ['text is not a string', { text: 42 }],
    ['unknown field', { text: 'Hello', extra: true }],
    ['array instead of object', ['Hello']],
    ['null body', null],
  ])('returns 400 VALIDATION_ERROR for %s', async (_name, body) => {
    await expectProblem(await postJson(body), 400, 'VALIDATION_ERROR');
  });

  it('returns 400 INVALID_JSON for broken JSON', async () => {
    await expectProblem(await post('{"text": "Hel'), 400, 'INVALID_JSON');
  });

  it('returns 415 when Content-Type is not JSON', async () => {
    const response = await post('text=Hello', { 'Content-Type': 'text/plain' });
    await expectProblem(response, 415, 'UNSUPPORTED_MEDIA_TYPE');
  });

  it('returns 413 when the body is larger than the limit', async () => {
    const response = await post(JSON.stringify({ text: 'a'.repeat(MAX_BODY_BYTES) }));
    await expectProblem(response, 413, 'PAYLOAD_TOO_LARGE');
  });

  it('counts the body limit in bytes, not characters', async () => {
    const response = await post(JSON.stringify({ text: 'я'.repeat(MAX_BODY_BYTES / 2) }));
    await expectProblem(response, 413, 'PAYLOAD_TOO_LARGE');
  });

  it('starts a new conversation for each message without conversationId (FR-16)', async () => {
    const first = await (await postJson({ text: 'Hello' })).json();
    const second = await (await postJson({ text: 'Hello' })).json();
    expect(second.reply).toBe(first.reply);
    expect(second.conversationId).not.toBe(first.conversationId);
  });

  it('returns the saved reply for a repeated Idempotency-Key without calling the model (CON-07)', async () => {
    const key = crypto.randomUUID();
    const first = await (await postJson({ text: 'Hello' })).json();
    const ai = fakeAi();
    const body = JSON.stringify({ text: 'Hello again', conversationId: first.conversationId });
    const headers = { ...JSON_HEADERS, 'Idempotency-Key': key };

    const sent = await (await post(body, headers, ai)).json();
    const repeated = await (await post(body, headers, ai)).json();

    expect(repeated).toEqual(sent);
    expect(ai.run).toHaveBeenCalledOnce();
  });

  it('returns 400 for an Idempotency-Key that is not a UUID', async () => {
    const response = await post(JSON.stringify({ text: 'Hi' }), {
      ...JSON_HEADERS,
      'Idempotency-Key': 'not-a-uuid',
    });
    await expectProblem(response, 400, 'VALIDATION_ERROR');
  });
});

describe('logging (NFR-04, TM-003, OBS-06, PRV-001)', () => {
  it('logs model usage without the message text, the reply or the IP address', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    await postJson({ text: 'my secret phrase' });

    const lines = log.mock.calls.map(([line]) => line);
    const output = lines.join('\n');
    expect(output).not.toContain('my secret phrase');
    expect(output).not.toContain(MODEL_REPLY);
    expect(output).not.toContain('198.51.100.');
    const entry = JSON.parse(lines.at(-1));
    expect(entry).toMatchObject({
      event: 'request.completed',
      status: 200,
      textLength: 'my secret phrase'.length,
      model: '@cf/meta/llama-4-scout-17b-16e-instruct',
      attempts: 1,
      inputTokens: 120,
      outputTokens: 9,
      outcome: 'ok',
    });
    expect(entry.requestId).toBeTruthy();
  });
});
