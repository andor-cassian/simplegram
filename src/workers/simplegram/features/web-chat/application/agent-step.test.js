// Разбор шага агентного цикла (FR-111, FR-112, FR-256, FR-257, FM-067, FM-078).

import { describe, expect, it } from 'vitest';
import { STEP, parseStep } from './agent-step.js';

const TOOLS = ['search_history', 'search_documents'];
const step = (output, toolCalls) => parseStep(output, toolCalls, TOOLS);
const lastStep = (output, toolCalls) => parseStep(output, toolCalls, []);
const search = (query, tool = 'search_history') => ({ kind: STEP.search, tool, query });

describe('parseStep: final answer', () => {
  it('takes plain text on a step with tools and trims it', () => {
    expect(step(' Hi ')).toEqual({ kind: STEP.reply, reply: 'Hi' });
  });

  it('takes the usual JSON on both kinds of steps', () => {
    for (const read of [step, lastStep]) {
      expect(read('{"reply": "Hi"}')).toEqual({ kind: STEP.reply, reply: 'Hi' });
      expect(read({ reply: ' Hi ' })).toEqual({ kind: STEP.reply, reply: 'Hi' });
    }
  });

  it('treats a text that only contains a call as an ordinary answer (FM-078)', () => {
    const reply = 'Example: {"name": "search_history", "parameters": {"query": "x"}}';
    expect(step(reply)).toEqual({ kind: STEP.reply, reply });
  });

  it('keeps an answer in brackets that names no tool', () => {
    expect(step('[See the hangar (deck 2)]').kind).toBe(STEP.reply);
  });

  it('rejects an empty or too long answer', () => {
    for (const output of ['  ', null, 'x'.repeat(4001), { reply: '' }, { action: 'delete' }]) {
      expect(step(output).kind).toBe(STEP.bad);
    }
  });

  it('on the last step takes only the ChatReply schema', () => {
    for (const output of ['plain text', { reply: 'Hi', extra: 1 }, { reply: ' ' }, null]) {
      expect(lastStep(output).kind).toBe(STEP.bad);
    }
  });
});

describe('parseStep: tool request (FR-111, FR-256)', () => {
  it('reads tool_calls in both shapes, with arguments as an object or a JSON string', () => {
    expect(step(null, [{ name: 'search_history', arguments: { query: ' Bluebird ' } }])).toEqual(
      search('Bluebird'),
    );
    const call = { name: 'search_documents', arguments: '{"query": "Venator length"}' };
    expect(step('', [{ id: 'x', type: 'function', function: call }])).toEqual(
      search('Venator length', 'search_documents'),
    );
  });

  it.each([
    ['JSON', '{"name": "search_documents", "parameters": {"query": "Venator"}}'],
    ['JSON with arguments', '{"name": "search_documents", "arguments": {"query": "Venator"}}'],
    ['an object', { name: 'search_documents', parameters: { query: 'Venator' } }],
    ['brackets', '[search_documents(query="Venator")]'],
    ['brackets after words', 'Let me check. [search_documents(query="Venator")]'],
    ['brackets with marks', "<|python_start|>[L.search_documents(query='Venator')]<|python_end|>"],
  ])('reads a call written as text: %s (AC-268)', (_, output) => {
    expect(step(output)).toEqual(search('Venator', 'search_documents'));
  });

  it('marks another tool or a bad query as an invalid call (FR-112, AC-128)', () => {
    const other = step({ name: 'delete_history', parameters: { id: 1 } });
    expect(other.kind).toBe(STEP.invalid);
    expect(other.reason).toContain('delete_history');
    expect(step('[search_history()]').kind).toBe(STEP.invalid);
    for (const args of [{}, { query: ' ' }, { query: 'x'.repeat(201) }, { query: 5 }, '{oops']) {
      expect(step(null, [{ name: 'search_history', arguments: args }]).kind).toBe(STEP.invalid);
    }
  });

  it('does not run a tool that this step does not offer', () => {
    const call = [{ name: 'search_documents', arguments: { query: 'Venator' } }];
    expect(parseStep(null, call, ['search_history']).kind).toBe(STEP.invalid);
  });

  it('on the last step any tool request is output off the schema', () => {
    const written = '{"name": "search_history", "arguments": {"query": "x"}}';
    expect(lastStep(written).kind).toBe(STEP.bad);
    expect(lastStep({ reply: written }).kind).toBe(STEP.bad);
    expect(lastStep(null, [{ name: 'search_history', arguments: {} }]).kind).toBe(STEP.bad);
  });
});
