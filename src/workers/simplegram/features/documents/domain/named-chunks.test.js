// Чанки о названных в вопросе (docs/specs/name-search.md, FR-286…FR-289).

import { describe, expect, it } from 'vitest';
import { findNamedChunks } from './named-chunks.js';

const chunk = (id, section, text = '') => ({ id, section, text });
const CHUNKS = [
  chunk('venator', 'Venator-class Star Destroyer'),
  chunk('episode', 'Season 2, episode 10: Make It Stop', 'Kleya enters the hospital.'),
  chunk('acclamator', 'Acclamator-class transgalactic military assault ship'),
  chunk('acclamator-2', 'Acclamator-class transgalactic military assault ship'),
  chunk('places', 'Planets and moons', '**Aldhani** is a green planet.'),
  chunk('aldhani', 'Season 1, episode 4: Aldhani'),
  chunk('rebels', 'Rebels', '**Luthen Rael** runs a network. **Kleya Marki** is his assistant.'),
  chunk('home-one', 'MC80A Home One Type Heavy Star Cruiser'),
  chunk('imperial-2', 'Imperial II-class Star Destroyer'),
  chunk('imperial-1', 'Imperial I-class Star Destroyer'),
];
const find = (query) => findNamedChunks(query, CHUNKS);

describe('findNamedChunks', () => {
  it.each([
    ['How long is the Acclamator?', 'acclamator'],
    ['Acclamator length', 'acclamator'],
    ['Compare Acclamator', 'acclamator'],
    ['What is the MC80?', 'home-one'],
    ['How many crew members does Home One need?', 'home-one'],
    ['How long is the Imperial I-class Star Destroyer?', 'imperial-1'],
  ])('AC-308 finds the section named after the ship: %s', (query, id) => {
    expect(find(query)).toEqual([id]);
  });

  it.each(['Who is Kleya?', 'Who is Luthen Rael?', 'who is kleya?', 'who is luthen rael'])(
    'AC-309 finds the chunk that describes the name, not one that mentions it: %s',
    (query) => expect(find(query)).toEqual(['rebels']),
  );

  it('AC-310 prefers a section named after the name to a term', () => {
    expect(find('Who hires him for Aldhani?')).toEqual(['aldhani']);
  });

  it('AC-311 takes one chunk for each name, no more than three', () => {
    expect(find('Is the Venator longer than the Acclamator?')).toEqual(['venator', 'acclamator']);
    expect(find('Venator, Acclamator, Aldhani and Kleya')).toHaveLength(3);
  });

  it('AC-313 does not take a word shared by several sections for a name', () => {
    expect(find('Which Star Destroyer is the fastest?')).toEqual([]);
  });

  it('AC-313 does not take a side for a ship', () => {
    const one = [chunk('imperial-1', 'Imperial I-class Star Destroyer')];
    expect(findNamedChunks('What is the longest Imperial warship?', one)).toEqual([]);
  });

  it.each(['Hello', 'Who is Napoleon?', 'What is the capital of France?', 'how long is it?', ''])(
    'AC-312 finds nothing without a known name: %s',
    (query) => expect(find(query)).toEqual([]),
  );
});
