// Чанки о том, кого назвали в вопросе (docs/specs/name-search.md, FR-286…FR-289). Модель переранжирования
// не знает редких имён: описание Клеи получает 0,013 при пороге 0,2. Поэтому чанк, у которого имя стоит в
// названии раздела или выделено как термин, берётся независимо от оценки. Чистые функции.

import { queryWords } from './search-query.js';

// Каждый такой чанк занимает место в бюджете документов.
const MAX_NAMED = 3;
// Слово имени: с большой буквы или с цифрой после буквы (MC80A, CR90). Слова одного имени стоят подряд.
const NAME_WORD = String.raw`(?:\p{Lu}[\p{L}\p{N}]*|\p{L}+\p{N}[\p{L}\p{N}]*)(?:[-/][\p{L}\p{N}]+)*`;
const NAMES = new RegExp(
  String.raw`(?<![\p{L}\p{N}])${NAME_WORD}(?:[ ]${NAME_WORD})*(?![\p{L}\p{N}])`,
  'gu',
);
// «Imperial warship» — сторона, а не корабль Imperial I.
const SIDES = new Set(['imperial', 'rebel', 'republic', 'separatist', 'star', 'wars']);
const TERMS = /\*\*([^*\n]+)\*\*/gu;
const HAS_DIGIT = /\d/;

const wordsOf = (text) =>
  text
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);

// Имена вопроса; у каждого — варианты списком слов. Вопрос целиком с маленькой буквы («who is kleya?»)
// сам считается именем.
function namesOf(query) {
  const names = (query.match(NAMES) ?? [])
    .filter((name) => queryWords(name).some((word) => !SIDES.has(word)))
    .map(wordsOf)
    // «Compare Venator»: первое слово фразы может быть не частью имени.
    .map((words) => (words.length > 1 ? [words, words.slice(1)] : [words]));
  const asked = queryWords(query);
  return names.length > 0 || asked.length === 0 ? names : [[asked]];
}

// Обозначение подходит и как начало слова: «MC80» — это «MC80A», как в полнотекстовом поиске.
function includesName(title, name) {
  const words = wordsOf(title);
  return name.every((part) =>
    words.some((word) => word === part || (HAS_DIGIT.test(part) && word.startsWith(part))),
  );
}

// Лучший чанк раздела с таким именем. Слово, которое подходит разным разделам («Imperial»), не имя.
function sectionChunk(name, chunks) {
  const found = chunks.filter(({ section }) => includesName(section, name));
  return new Set(found.map(({ section }) => section)).size === 1 ? found[0] : undefined;
}

const isTermOf = (name) => (chunk) =>
  [...chunk.text.matchAll(TERMS)].some(([, term]) => includesName(term, name));

// chunks — кандидаты в порядке объединения двух поисков, не по оценке модели: для имён она ненадёжна
// и из раздела об Acclamator выбирала чанк без длины. → id чанков о названных, не больше MAX_NAMED.
export function findNamedChunks(query, chunks) {
  const ids = new Set();
  for (const variants of namesOf(query)) {
    const find = (search) => variants.map(search).find(Boolean);
    const chunk =
      find((name) => sectionChunk(name, chunks)) ?? find((name) => chunks.find(isTermOf(name)));
    if (chunk) ids.add(chunk.id);
    if (ids.size === MAX_NAMED) break;
  }
  return [...ids];
}
