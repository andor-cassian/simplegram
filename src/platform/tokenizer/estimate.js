// Оценка числа токенов сверху без словаря (FR-53, TM-026): токен BPE Llama 4 в среднем длиннее
// 1,5 байта UTF-8 на любых проверенных текстах — английском, русском, знаках, эмодзи.

const encoder = new TextEncoder();

export const estimateTokens = (text) => Math.ceil(encoder.encode(text).length / 1.5);
