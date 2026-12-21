import { describe, expect, it } from 'vitest';
import { MAX_FACTS, MAX_FACT_LENGTH, normalizeFact, validFacts } from './memory-facts.js';

describe('normalizeFact', () => {
  it('ignores case, repeated spaces and trailing punctuation', () => {
    expect(normalizeFact('  Проект   называется Борей. ')).toBe('проект называется борей');
    expect(normalizeFact('Проект называется Борей!?')).toBe(
      normalizeFact('проект называется борей'),
    );
  });
});

describe('validFacts', () => {
  it('keeps valid facts with trimmed text and their normalized form', () => {
    expect(validFacts([{ kind: 'detail', text: ' Проект  называется Борей. ' }])).toEqual([
      { kind: 'detail', text: 'Проект называется Борей.', norm: 'проект называется борей' },
    ]);
  });

  it('drops facts with an unknown kind, empty or too long text, or not an object', () => {
    const long = 'x'.repeat(MAX_FACT_LENGTH + 1);
    const facts = validFacts([
      { kind: 'mood', text: 'Посетитель доволен.' },
      { kind: 'detail', text: '   ' },
      { kind: 'detail', text: long },
      { kind: 'detail', text: 42 },
      null,
      'text',
      { kind: 'decision', text: 'Посетитель выбрал SQLite.' },
    ]);
    expect(facts.map(({ text }) => text)).toEqual(['Посетитель выбрал SQLite.']);
  });

  it('keeps one copy of facts repeated within one answer', () => {
    const facts = validFacts([
      { kind: 'detail', text: 'Проект называется Борей.' },
      { kind: 'visitor', text: 'проект называется борей' },
    ]);
    expect(facts).toHaveLength(1);
  });

  it('keeps at most five facts', () => {
    const raw = Array.from({ length: 15 }, (_, index) => ({
      kind: 'detail',
      text: `Fact ${index}`,
    }));
    expect(validFacts(raw)).toHaveLength(MAX_FACTS);
  });

  it('treats a missing or malformed list as no facts', () => {
    expect(validFacts(undefined)).toEqual([]);
    expect(validFacts({ kind: 'detail', text: 'x' })).toEqual([]);
  });
});
