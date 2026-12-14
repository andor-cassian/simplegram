// Оценка числа токенов сверху без словаря (FR-53, TM-026): токен BPE Llama 4 в среднем длиннее
// 1,5 байта UTF-8 на любых проверенных текстах — английском, русском, знаках, эмодзи.

const BYTES_PER_TOKEN = 1.5;
const encoder = new TextEncoder();

export const estimateTokens = (text) => Math.ceil(encoder.encode(text).length / BYTES_PER_TOKEN);

// Запасной токенизатор с тем же интерфейсом, что у createBpeTokenizer: count и truncate по оценке.
// truncate режет по целым символам, чтобы оценка начала текста не превышала maxTokens.
export function createEstimateTokenizer() {
  return {
    count: estimateTokens,
    truncate(text, maxTokens) {
      const maxBytes = Math.floor(maxTokens * BYTES_PER_TOKEN);
      let bytes = 0;
      let end = 0;
      for (const char of text) {
        bytes += encoder.encode(char).length;
        if (bytes > maxBytes) return text.slice(0, end);
        end += char.length;
      }
      return text;
    },
  };
}
