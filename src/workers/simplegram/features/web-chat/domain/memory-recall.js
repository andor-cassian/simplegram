// Поиск в долговременной памяти (FR-61, ADR-0008; с этапа 10 — инструмент search_history, FR-108,
// ADR-0012). Чистые функции: слова для поиска, выражение FTS5, отбор найденного по бюджету и текст
// результата. Сам поиск — в адаптере.
//
// Выражение поиска собирается только из букв и цифр вопроса и передаётся в SQL параметром,
// поэтому кавычки и операторы FTS5 из вопроса в запрос не попадают (TM-029).

import { CONTEXT_TAG, tagged } from './conversation-context.js';

const MIN_TERM_LENGTH = 3;
const PREFIX_LENGTH = 5;
const MAX_TERMS = 12;

// Служебные слова русского и английского и слова вежливости: по ним поиск не нужен (FR-61, FM-034).
const STOP_WORDS = new Set(
  [
    // русский
    'как',
    'что',
    'это',
    'этот',
    'эта',
    'эти',
    'так',
    'там',
    'тут',
    'где',
    'кто',
    'когда',
    'почему',
    'зачем',
    'какой',
    'какая',
    'какое',
    'какие',
    'мой',
    'моя',
    'моё',
    'мое',
    'мои',
    'меня',
    'мне',
    'мной',
    'твой',
    'твоя',
    'тебя',
    'тебе',
    'вас',
    'вам',
    'ваш',
    'ваша',
    'его',
    'она',
    'они',
    'оно',
    'нас',
    'нам',
    'наш',
    'для',
    'при',
    'про',
    'над',
    'под',
    'без',
    'или',
    'если',
    'чтобы',
    'тоже',
    'также',
    'уже',
    'еще',
    'ещё',
    'был',
    'была',
    'было',
    'были',
    'быть',
    'есть',
    'нет',
    'все',
    'всё',
    'вот',
    'ну',
    'даже',
    'только',
    'очень',
    'можно',
    'нужно',
    'надо',
    'пожалуйста',
    'спасибо',
    'привет',
    'хорошо',
    'ладно',
    'понятно',
    'помнишь',
    'напомни',
    'скажи',
    'расскажи',
    // английский
    'the',
    'and',
    'are',
    'was',
    'were',
    'you',
    'your',
    'yours',
    'my',
    'mine',
    'our',
    'his',
    'her',
    'its',
    'they',
    'them',
    'their',
    'this',
    'that',
    'these',
    'those',
    'what',
    'which',
    'who',
    'whom',
    'when',
    'where',
    'why',
    'how',
    'for',
    'with',
    'from',
    'about',
    'into',
    'did',
    'does',
    'have',
    'has',
    'had',
    'can',
    'could',
    'would',
    'should',
    'will',
    'not',
    'but',
    'also',
    'just',
    'please',
    'thanks',
    'thank',
    'hello',
    'okay',
    'remember',
    'tell',
  ].map((word) => word.toLowerCase()),
);

// Слова запроса для поиска: от 3 символов, без служебных; длинные — префиксом из 5 букв,
// чтобы находить другие формы слова («проекта» → «проек»). Не больше 12.
export function searchTerms(question) {
  const terms = [];
  for (const word of question.toLowerCase().split(/[^\p{L}\p{N}]+/u)) {
    if (word.length < MIN_TERM_LENGTH || STOP_WORDS.has(word)) continue;
    const term = word.length > PREFIX_LENGTH ? word.slice(0, PREFIX_LENGTH) : word;
    if (!terms.includes(term)) terms.push(term);
    if (terms.length === MAX_TERMS) break;
  }
  return terms;
}

// Выражение FTS5 MATCH: каждое слово — в кавычках с префиксом, через OR.
export const matchExpression = (terms) => terms.map((term) => `"${term}"*`).join(' OR ');

// Тексты результата search_history без найденных записей (FR-109, FR-112, FR-115, FM-066).
export const SEARCH_RESULT = Object.freeze({
  // Подсказка после «No matches.»: видимые сообщения в поиск не входят, а модель без неё отвечала
  // «не помню» при ответе в окне (eval 2026-12-22, docs/evals/llama-4-scout/history-search.md).
  noMatches: 'No matches. The answer may still be in the conversation above.',
  noTerms: 'No search terms in query.',
  unavailable: 'Search unavailable.',
  repeated: 'Same query already searched.',
});

// Отбор найденных записей по порядку релевантности в пределах limit токенов: запись целиком или
// никак (FR-62). hits: [{ tokens, … }]. Обёртку результата считает агентный цикл.
export function selectRecords(hits, limit) {
  let tokens = 0;
  const records = [];
  for (const hit of hits) {
    if (tokens + hit.tokens <= limit) {
      records.push(hit);
      tokens += hit.tokens;
    }
  }
  return records;
}

// Время модели — с точностью до минуты (PRV-006); у записей до этапа 10 его нет (FR-120).
const minuteOf = (iso) => (iso ? `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC` : 'time unknown');
const dayOf = (iso) => (iso ? iso.slice(0, 10) : 'date unknown');

const recordText = (record) =>
  record.source === 'fact'
    ? `- ${record.text} (fact from #${record.firstPair}, ${dayOf(record.createdAt)})`
    : `#${record.seq} · ${minuteOf(record.createdAt)}\nVisitor: ${record.text}\nAssistant: ${record.reply}`;

// Результат search_history в теге <search_results> (FR-109): найденные записи или текст
// SEARCH_RESULT. Закрывающий тег внутри экранируется (FR-91, TM-035).
export const searchResultContent = (records, emptyText = SEARCH_RESULT.noMatches) =>
  tagged(
    CONTEXT_TAG.searchResults,
    records.length > 0 ? records.map(recordText).join('\n\n') : emptyText,
  );

export const countRecall = (records, source) =>
  records.filter((record) => record.source === source).length;
