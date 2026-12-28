// Объединение двух списков поиска (FR-252, AC-266).

import { describe, expect, it } from 'vitest';
import { mergeByRank, sortByScore } from './merge-results.js';

describe('mergeByRank', () => {
  it('AC-266 keeps chunks of both lists and puts a chunk found twice first', () => {
    const merged = mergeByRank(['meaning', 'both'], ['word', 'both']);
    expect(merged[0]).toBe('both');
    expect([...merged].sort()).toEqual(['both', 'meaning', 'word']);
  });

  it('keeps the order of the only list', () => {
    expect(mergeByRank(['a', 'b'], [])).toEqual(['a', 'b']);
    expect(mergeByRank([], ['a', 'b'])).toEqual(['a', 'b']);
  });
});

describe('sortByScore', () => {
  it('puts the best score first and keeps the merged order of equal scores', () => {
    const scores = new Map([
      ['a', 0.1],
      ['b', 0.9],
      ['c', 0.1],
    ]);
    expect(sortByScore(['a', 'b', 'c'], scores)).toEqual(['b', 'a', 'c']);
  });
});
