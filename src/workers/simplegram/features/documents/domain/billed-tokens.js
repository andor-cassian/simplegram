// Сколько входных токенов оплачивает вызов bge-m3 или bge-reranker-base (FR-246, FR-262). Модели не
// возвращают usage. Все тексты вызова дополняются до самого длинного, и дополнение тоже оплачивается.

// Словарь у bge свой: на наших чанках токенов на 13 % больше, чем по словарю Llama 4 (ADR-0019).
const BGE_TO_LLAMA = 1.13;

// lengths — токены каждого текста вызова по словарю Llama 4.
export const billedTokens = (lengths) =>
  Math.ceil(lengths.length * Math.max(0, ...lengths) * BGE_TO_LLAMA);
