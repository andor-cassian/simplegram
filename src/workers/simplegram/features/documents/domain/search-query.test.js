import { describe, expect, it } from 'vitest';
import { mergeByRank } from './merge-results.js';
import { matchWords, normalizeQuery, queryWords } from './search-query.js';

describe('query normalization (FR-249, FR-251)', () => {
  it('removes extra spaces', () => {
    expect(normalizeQuery('  Who is\n  Luthen? ')).toBe('Who is Luthen?');
  });

  it('keeps names and codes, drops the words of the question', () => {
    expect(queryWords('What is the length of the MC80A and the TIE/ln?')).toEqual([
      'length',
      'mc80a',
      'tie',
      'ln',
    ]);
  });

  it('a greeting has nothing to search for', () => {
    expect(queryWords('Hello! How are you?')).toEqual([]);
  });

  it('FTS5 operators and quotes from the question do not reach the expression', () => {
    expect(matchWords(queryWords('"Andor" NEAR(x) OR text:* MC80'))).toBe(
      '"andor" OR "near" OR "text" OR "mc80"*',
    );
  });
});

describe('merging by rank (FR-252)', () => {
  it('a chunk from both lists is above the leaders of one list', () => {
    expect(mergeByRank(['a', 'both', 'c'], ['x', 'both'])[0]).toBe('both');
  });

  it('keeps the order of a single list', () => {
    expect(mergeByRank(['a', 'b'], [])).toEqual(['a', 'b']);
  });
});
