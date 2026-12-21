// Разбор шага агентного цикла (FR-111, FR-112, FM-067, FM-078).

import { describe, expect, it } from 'vitest';
import { STEP, parseStep } from './agent-step.js';

const withTool = { toolAllowed: true };
const lastStep = { toolAllowed: false };

describe('parseStep: final answer', () => {
  it('takes a reply by either schema and trims it', () => {
    expect(parseStep({ action: 'reply', reply: ' Hi ' }, undefined, withTool)).toEqual({
      kind: STEP.reply,
      reply: 'Hi',
    });
    expect(parseStep('{"reply": "Hi"}', undefined, withTool)).toEqual({
      kind: STEP.reply,
      reply: 'Hi',
    });
    expect(parseStep({ reply: 'Hi' }, undefined, lastStep).kind).toBe(STEP.reply);
  });

  it('treats a text that only contains a call as an ordinary answer (FM-078)', () => {
    const reply = 'Example: {"name": "search_history", "parameters": {"query": "x"}}';
    expect(parseStep({ reply }, undefined, withTool)).toEqual({ kind: STEP.reply, reply });
  });

  it('rejects output off the schema: empty, extra field, too long, action without reply', () => {
    for (const output of [
      { reply: '   ' },
      { reply: 'Hi', extra: 1 },
      { reply: 'x'.repeat(4001) },
      { action: 'reply' },
      { action: 'delete' },
      'plain text',
      null,
    ]) {
      expect(parseStep(output, undefined, withTool).kind).toBe(STEP.bad);
    }
  });
});

describe('parseStep: tool request in three forms (FR-111)', () => {
  it('reads the action field of AgentStep', () => {
    expect(
      parseStep({ action: 'search_history', query: ' project name ' }, undefined, withTool),
    ).toEqual({ kind: STEP.search, query: 'project name' });
  });

  it('reads tool_calls in both shapes, with arguments as an object or a JSON string', () => {
    expect(
      parseStep(null, [{ name: 'search_history', arguments: { query: 'Bluebird' } }], withTool),
    ).toEqual({ kind: STEP.search, query: 'Bluebird' });
    expect(
      parseStep(
        null,
        [{ function: { name: 'search_history', arguments: '{"query": "Bluebird"}' } }],
        withTool,
      ),
    ).toEqual({ kind: STEP.search, query: 'Bluebird' });
  });

  it('reads a response or a reply that is wholly a call JSON (AC-124)', () => {
    const call = '{"name": "search_history", "parameters": {"query": "Bluebird"}}';
    expect(parseStep(call, undefined, withTool)).toEqual({ kind: STEP.search, query: 'Bluebird' });
    expect(parseStep({ action: 'reply', reply: ` ${call} ` }, undefined, withTool)).toEqual({
      kind: STEP.search,
      query: 'Bluebird',
    });
  });

  it('marks another tool or a bad query as an invalid call (FR-112, AC-128)', () => {
    const other = parseStep(
      { name: 'delete_history', parameters: { id: 1 } },
      undefined,
      withTool,
    );
    expect(other.kind).toBe(STEP.invalid);
    expect(other.reason).toContain('delete_history');
    for (const args of [{}, { query: '' }, { query: 'x'.repeat(201) }, { query: 5 }]) {
      expect(parseStep(null, [{ name: 'search_history', arguments: args }], withTool).kind).toBe(
        STEP.invalid,
      );
    }
  });

  it('on the last step any tool request is output off the schema', () => {
    expect(parseStep({ action: 'search_history', query: 'x' }, undefined, lastStep).kind).toBe(
      STEP.bad,
    );
    expect(
      parseStep({ reply: '{"name": "search_history", "arguments": {"query": "x"}}' }, undefined, lastStep)
        .kind,
    ).toBe(STEP.bad);
    expect(parseStep(null, [{ name: 'search_history', arguments: {} }], lastStep).kind).toBe(
      STEP.bad,
    );
  });
});
