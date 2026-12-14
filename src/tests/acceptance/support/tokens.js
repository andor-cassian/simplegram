// Помощники приёмочных тестов этапа 5 (не тесты). Изменять только по явному запросу инженера (DEV-03).
//
// Числа токенов в тестах точные, без подсчёта в самих тестах: токенизатор Llama 4 считает
// одно эмодзи 😀 ровно как 2 токена (замер на словаре модели 2026-12-14). В JavaScript эмодзи
// занимает 2 символа UTF-16, то есть 1 токен на символ строки.

export const EMOJI = '😀';

// Текст ровно из `tokens` токенов (чётное число).
export function emojiTokens(tokens) {
  if (tokens % 2 !== 0) throw new Error('emojiTokens: нужно чётное число токенов');
  return EMOJI.repeat(tokens / 2);
}

// Обычный текст для проверки лимита страницы: русский и английский — не больше 1 токена на 3 символа.
export const RUSSIAN_SENTENCE =
  'Привет! Меня зовут Анна, я живу в Берлине и учусь на инженера. Расскажи, пожалуйста, как устроена память чата. ';
export const ENGLISH_SENTENCE =
  'Hello! My name is Ann, I live in Berlin and study engineering. Please explain how the chat memory works. ';

export const textOfLength = (sentence, length) =>
  sentence.repeat(Math.ceil(length / sentence.length)).slice(0, length);
