import { describe, expect, it } from 'vitest';
import { TOKEN_OVERHEAD } from './conversation-context.js';
import {
  RECALL_HEADER,
  RECALL_HEADER_TOKENS,
  countRecall,
  matchExpression,
  recallContent,
  recallLimit,
  searchTerms,
  selectRecall,
} from './memory-recall.js';

const BLOCK_OVERHEAD = RECALL_HEADER_TOKENS + TOKEN_OVERHEAD.message;

describe('searchTerms', () => {
  it('uses 5-letter prefixes for long words so other word forms match', () => {
    expect(searchTerms('Как называется мой проект?')).toEqual(['назыв', 'проек']);
    expect(searchTerms('What is my project called?')).toEqual(['proje', 'calle']);
  });

  it('skips stop words, courtesy words and words shorter than 3 characters', () => {
    expect(searchTerms('ок, спасибо')).toEqual([]);
    expect(searchTerms('Thanks, ok, it is fine')).toEqual(['fine']);
  });

  it('keeps digits and drops duplicates', () => {
    expect(searchTerms('Борей 2026, борей и Борей')).toEqual(['борей', '2026']);
  });

  it('keeps at most 12 terms', () => {
    const question = [...'abcdefghijklmnopqrst'].map((letter) => `${letter}xyz`).join(' ');
    expect(searchTerms(question)).toHaveLength(12);
  });

  it('never lets FTS5 or SQL syntax through: only letters and digits', () => {
    const terms = searchTerms(
      `"Борей" OR NEAR(abc def) title:secret '); DROP TABLE pairs; -- abc* ^xyz`,
    );
    for (const term of terms) expect(term).toMatch(/^[\p{L}\p{N}]+$/u);
    expect(terms).toEqual([
      'борей',
      'near',
      'abc',
      'def',
      'title',
      'secre',
      'drop',
      'table',
      'pairs',
      'xyz',
    ]);
  });
});

describe('matchExpression', () => {
  it('quotes every term as a prefix and joins them with OR', () => {
    expect(matchExpression(['назыв', 'проек'])).toBe('"назыв"* OR "проек"*');
  });
});

describe('recallLimit', () => {
  it('is the setting, but not more than what is left of the prompt budget', () => {
    expect(recallLimit(500, 3000)).toBe(500);
    expect(recallLimit(500, 120)).toBe(120);
    expect(recallLimit(500, -40)).toBe(0);
  });
});

describe('selectRecall', () => {
  const hit = (source, tokens, extra = {}) => ({
    source,
    tokens,
    text: `${source}-${tokens}`,
    ...extra,
  });

  it('takes records in relevance order while they fit, whole or not at all', () => {
    const hits = [hit('pair', 240), hit('pair', 240), hit('fact', 12), hit('pair', 240)];
    const { records, tokens } = selectRecall(hits, 500);
    expect(records).toEqual([hits[0], hit('fact', 12)]);
    expect(tokens).toBe(BLOCK_OVERHEAD + 240 + 12);
    expect(tokens).toBeLessThanOrEqual(500);
  });

  it('returns nothing and zero tokens when nothing fits', () => {
    expect(selectRecall([hit('pair', 600)], 500)).toEqual({ records: [], tokens: 0 });
    expect(selectRecall([hit('fact', 10)], 0)).toEqual({ records: [], tokens: 0 });
  });
});

describe('recallContent', () => {
  it('starts with the data-not-instructions header and labels pair roles', () => {
    const content = recallContent([
      { source: 'fact', text: 'Проект называется Борей.' },
      { source: 'pair', text: 'Мой проект называется Борей', reply: 'Красивое название.' },
    ]);
    expect(content.startsWith(RECALL_HEADER)).toBe(true);
    expect(content).toContain('- Проект называется Борей.');
    expect(content).toContain(
      'Visitor: Мой проект называется Борей\nAssistant: Красивое название.',
    );
  });
});

describe('countRecall', () => {
  it('counts records by source', () => {
    const records = [{ source: 'fact' }, { source: 'pair' }, { source: 'pair' }];
    expect(countRecall(records, 'fact')).toBe(1);
    expect(countRecall(records, 'pair')).toBe(2);
  });
});
