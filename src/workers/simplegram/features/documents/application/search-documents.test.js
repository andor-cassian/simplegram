// Шаги гибридного поиска и их сбои (FR-249…FR-254, AC-266, AC-269, AC-270). Хранилища и модели подменяются.

import { afterEach, describe, expect, it, vi } from 'vitest';
import { MIN_SCORE, searchDocuments } from './search-documents.js';

afterEach(() => vi.useRealTimers());

const down = async () => {
  throw new TypeError('down');
};
const never = () => new Promise(() => {});
const chunk = (id) => ({ id, document: 'Ships', section: id, text: `Text ${id}`, tokens: 10 });
const SCORES = { meaning: 0.5, both: 0.9, word: 0.7, other: 0.01 };

function deps({ store = {}, ...models } = {}) {
  return {
    store: {
      hasDocuments: async () => true,
      findByVector: vi.fn(async () => ['meaning', 'both', 'other']),
      findByWords: vi.fn(async () => ['word', 'both']),
      readChunks: async (ids) => new Map(ids.map((id) => [id, chunk(id)])),
      ...store,
    },
    embed: async () => [0.1],
    rerank: vi.fn(async (_query, chunks) => chunks.map(({ id }) => SCORES[id])),
    ...models,
  };
}
const search = (options) => searchDocuments('How long is the MC80A?', deps(options));
const idsOf = ({ chunks }) => chunks.map(({ id }) => id);
const stepsOf = ({ failures }) => failures.map(({ step }) => step);

describe('searchDocuments', () => {
  it('AC-266 scores the chunks of both searches and drops the unrelated', async () => {
    const result = await search();
    expect(result.status).toBe('ok');
    expect(idsOf(result)).toEqual(['both', 'word', 'meaning']);
    expect(result.chunks.every(({ score }) => score >= MIN_SCORE)).toBe(true);
    expect(result.failures).toEqual([]);
  });

  it('AC-269 finds nothing when every chunk is below the threshold', async () => {
    const result = await search({ rerank: async (_query, chunks) => chunks.map(() => 0.08) });
    expect(result).toMatchObject({ status: 'ok', chunks: [] });
  });

  it('AC-308 keeps the chunk about the named ship first, whatever its score', async () => {
    const sections = { other: 'MC80A Star Cruiser' };
    const readChunks = async (ids) =>
      new Map(ids.map((id) => [id, { ...chunk(id), section: sections[id] ?? id }]));
    expect(idsOf(await search({ store: { readChunks } }))).toEqual([
      'other',
      'both',
      'word',
      'meaning',
    ]);
  });

  it('AC-314 puts other chunks of the named ship before better scored strangers', async () => {
    const sections = { other: 'MC80A Star Cruiser', meaning: 'MC80A Star Cruiser' };
    const readChunks = async (ids) =>
      new Map(ids.map((id) => [id, { ...chunk(id), section: sections[id] ?? id }]));
    const findByWords = vi.fn(async () => ['other', 'word']);
    expect(idsOf(await search({ store: { readChunks, findByWords } }))).toEqual([
      'other',
      'meaning',
      'both',
      'word',
    ]);
  });

  it('AC-270 works on words when the embedding or Vectorize is down', async () => {
    for (const options of [{ embed: down }, { store: { findByVector: down } }]) {
      const result = await search(options);
      expect(idsOf(result)).toEqual(['both', 'word']);
      expect(result.failures).toEqual([{ step: 'vector', errorName: 'TypeError' }]);
    }
  });

  it('AC-270 works by meaning when the index of words is down', async () => {
    const result = await search({ store: { findByWords: down } });
    expect(idsOf(result)).toEqual(['both', 'meaning']);
    expect(stepsOf(result)).toEqual(['text']);
  });

  it('AC-270 keeps the merged order when the reranker is down', async () => {
    const result = await search({ rerank: down });
    expect(idsOf(result)[0]).toBe('both');
    expect(result.chunks).toHaveLength(4);
    expect(stepsOf(result)).toEqual(['rerank']);
  });

  it('AC-270 fails when both searches, the documents table or the chunks are down', async () => {
    const both = await search({ store: { findByVector: down, findByWords: down } });
    const table = await search({ store: { hasDocuments: down } });
    const chunks = await search({ store: { readChunks: down } });
    for (const { status, chunks: found } of [both, table, chunks]) {
      expect(status).toBe('failed');
      expect(found).toEqual([]);
    }
  });

  it('AC-270 does not wait for a model that never answers (NFR-76)', async () => {
    vi.useFakeTimers();
    const pending = search({ embed: never, rerank: never });
    await vi.advanceTimersByTimeAsync(4000);
    const result = await pending;
    expect(idsOf(result)).toEqual(['word', 'both']);
    expect(stepsOf(result)).toEqual(['vector', 'rerank']);
  });

  it('asks no model when there are no ready documents', async () => {
    const embed = vi.fn();
    const result = await search({ store: { hasDocuments: async () => false }, embed });
    expect(result).toEqual({ status: 'no_documents', chunks: [], failures: [] });
    expect(embed).not.toHaveBeenCalled();
  });

  it('leaves out a vector whose chunk is already deleted (FR-252)', async () => {
    const readChunks = async (ids) =>
      new Map(ids.filter((id) => id !== 'both').map((id) => [id, chunk(id)]));
    expect(idsOf(await search({ store: { readChunks } }))).toEqual(['word', 'meaning']);
  });
});
