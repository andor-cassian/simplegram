// Список моделей ответа (FR-150, ADR-0015). Новая модель: своя папка рядом, свои промпты
// в src/prompts/web-chat/<имя>/, запись здесь и короткое имя в контракте (ReplyModelId).

import { GEMMA_4_26B } from '../gemma-4-26b/gemma-4-26b.js';
import { GPT_OSS_20B } from '../gpt-oss-20b/gpt-oss-20b.js';
import { LLAMA_4_SCOUT } from '../llama-4-scout/llama-4-scout.js';

export const REPLY_MODELS = Object.freeze([LLAMA_4_SCOUT, GPT_OSS_20B, GEMMA_4_26B]);
export const DEFAULT_MODEL = LLAMA_4_SCOUT;

export const findModel = (id) => REPLY_MODELS.find((model) => model.id === id);
// Модель по имени; неизвестная или не указанная — модель по умолчанию (FR-146, FR-148).
export const modelOrDefault = (id) => findModel(id) ?? DEFAULT_MODEL;
