# Модели, промпты, лимиты

Решение: [ADR-0004](adr/0004-llm.md). Спецификация: [docs/specs/web-chat.md](specs/web-chat.md), этап 2.

## Модель

| Параметр | Значение | Где задан |
| --- | --- | --- |
| Модель | `@cf/meta/llama-4-scout-17b-16e-instruct` | `src/workers/simplegram/features/web-chat/adapters/model-config.js` |
| `max_tokens` | 400 | там же |
| `temperature` | 0,3 | там же |
| Тайм-аут | 20 с на сервере, 30 с в браузере | там же; `public/scripts/api-client.js` |
| Попыток при ответе не по схеме | 2 | там же |
| Привязка | `AI` | `src/workers/simplegram/wrangler.toml` |

Уровень автономности: один вызов на сообщение, без инструментов и памяти (AI-01, AI-16).

## Промпт

- Системный промпт: [src/prompts/web-chat/system.md](../src/prompts/web-chat/system.md). Подключается как текстовый модуль (правило `[[rules]]` в `wrangler.toml`).
- В модель уходят ровно два сообщения: системный промпт и текст посетителя ролью `user` (FR-10, AI-10).
- Ответ: structured output по [src/contracts/llm/chat-reply.schema.json](../src/contracts/llm/chat-reply.schema.json) через `response_format: json_schema`. Сервер проверяет его Zod-схемой `src/contracts/generated/chat-reply.js`.

## Лимиты стоимости (AI-13)

| Уровень | Лимит | Как обеспечен |
| --- | --- | --- |
| Запрос | не более ~50 нейронов | сообщение до 1000 символов, `max_tokens` 400 |
| Посетитель | 10 сообщений за 60 с с IP-адреса | Workers Rate Limiting, `MESSAGE_RATE_LIMITER` |
| Сутки | 10 000 нейронов (~200 ответов) | бесплатный тариф: Cloudflare отклоняет запросы сверх квоты до 00:00 UTC |

Расход смотреть: Cloudflare → AI → Workers AI → Usage.

## Наблюдаемость (OBS-06)

Запись `request.completed` в журнале Workers содержит `model`, `modelMs`, `attempts`, `inputTokens`, `outputTokens`, `outcome` (`ok`, `bad_output`, `error`, `timeout`, `binding_missing`, `rate_limited`). Ошибка Workers AI пишется отдельно событием `model.failed`. Текст сообщения, ответ и IP-адрес не журналируются.

## Eval

Не выполняется (решение инженера, ADR-0004, пункт 10). Модель проверяется только запросом к живому адресу после выпуска (`.github/workflows/deploy.yml`). После изменения промпта или модели инженер проверяет ответы вручную: обычный вопрос, сообщение на другом языке, просьба ответить Markdown, попытка узнать системный промпт.
