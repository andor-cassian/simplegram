import { afterEach, describe, expect, it, vi } from 'vitest';
import { app } from '../../../index.js';
import { MAX_BODY_BYTES } from './send-message.js';
import {
  problemSchema,
  sendMessageResponseSchema,
} from '../../../../../contracts/generated/simplegram.js';

const URL = 'http://localhost/api/v1/messages';

const post = (body, headers = { 'Content-Type': 'application/json' }) =>
  app.request(URL, { method: 'POST', headers, body });

const postJson = (value) => post(JSON.stringify(value));

async function expectProblem(response, status, code) {
  expect(response.status).toBe(status);
  expect(response.headers.get('Content-Type')).toBe('application/problem+json');
  const problem = problemSchema.parse(await response.json());
  expect(problem.code).toBe(code);
  expect(problem.status).toBe(status);
}

afterEach(() => vi.restoreAllMocks());

describe('POST /api/v1/messages', () => {
  it('replies Received to a valid message, matching the contract', async () => {
    const response = await postJson({ text: 'Hello' });
    expect(response.status).toBe(200);
    expect(sendMessageResponseSchema.parse(await response.json())).toEqual({ reply: 'Received' });
    expect(response.headers.get('X-Request-Id')).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('accepts 1000 characters surrounded by spaces', async () => {
    const response = await postJson({ text: `  ${'a'.repeat(1000)}  ` });
    expect(response.status).toBe(200);
  });

  it.each([
    ['empty text', { text: '' }],
    ['whitespace only', { text: ' \n\t ' }],
    ['1001 characters', { text: 'a'.repeat(1001) }],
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

  it('is safe to repeat: the same request gives the same answer', async () => {
    const first = await (await postJson({ text: 'Hello' })).json();
    const second = await (await postJson({ text: 'Hello' })).json();
    expect(second).toEqual(first);
  });
});

describe('logging (NFR-04, TM-003)', () => {
  it('logs the request without the message text', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    await postJson({ text: 'my secret phrase' });

    const lines = log.mock.calls.map(([line]) => line);
    expect(lines.join('\n')).not.toContain('my secret phrase');
    const entry = JSON.parse(lines.at(-1));
    expect(entry).toMatchObject({
      event: 'request.completed',
      status: 200,
      textLength: 'my secret phrase'.length,
    });
    expect(entry.requestId).toBeTruthy();
  });
});
