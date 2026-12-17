# simplegram

Простой публичный веб-чат на Cloudflare Workers: отвечает модель Llama 4 Scout и помнит разговор. Учебный проект курса по AI-инженерии, построен по правилам из `CLAUDE.md`.

## Назначение

- **Проблема:** нужен минимальный, но настоящий веб-чат, на котором можно проверить весь путь от браузера до Cloudflare и автоматический выпуск через GitHub Actions.
- **Пользователи:** любой, у кого есть ссылка. Входа нет.
- **Границы:** один разговор на браузер, входа нет; разговор хранится на сервере до 7 дней после последнего сообщения (срок задаётся в админке), кнопка New chat удаляет его сразу; старые сообщения модель помнит по сводке. Админка `/admin` пока открыта без входа.
- **Ограничения:** бесплатные тарифы Cloudflare и GitHub (около 200 ответов модели в сутки), без собственного домена.

## Функциональность

1. **Этап 1 (готов):** чат с ответом «Received», дневная и ночная тема.
2. **Этап 2 (готов):** ответ модели Llama 4 Scout через Workers AI, каждый запрос независим; метка «AI», ограничение 10 сообщений в минуту.
3. **Этап 3 (готов):** память чата — разговор в Durable Object, скользящее окно до 10 пар, сводка старых пар (фолд), компактинг при превышении бюджета 12 000 символов; разговор восстанавливается после обновления страницы, кнопка New chat, удаление через 7 дней.
4. **Этап 4 (готов):** админка `/admin` — параметры памяти, длина сообщения, срок хранения, параметры модели и все три промпта меняются без выпуска; сброс к значениям из репозитория, оценка стоимости, журнал 20 изменений. Входа нет до ДЗ 3, раздел 3 (ADR-0006).
5. **Этап 5 (готов):** лимиты памяти в токенах модели — свой токенизатор Llama 4: бюджет промпта 8 000, окно 4 000, сводка 500, сообщение 400 токенов; понятная ошибка для слишком длинного сообщения, длины промптов в токенах в админке, оценка токенов рядом с фактом в журнале (ADR-0007).
6. **Этап 6 (готов):** долговременная память — разговор хранится целиком, модель при сводке выделяет факты, перед каждым ответом поиск FTS5 по словам вопроса добавляет найденные факты и старые пары блоком «Из памяти»; лимит подгрузки в админке (ADR-0008).
7. **Этап 7 (готов):** точность подсчёта токенов — на каждом ответе грубая оценка, токенизатор и факт Workers AI `usage.prompt_tokens`; последние 100 образцов и коэффициенты в блоке админки «Token accuracy», предупреждение в журнале при расхождении больше порога; к бюджету не применяются (ADR-0009).

Спецификации: [docs/specs/web-chat.md](docs/specs/web-chat.md) (этапы 1–3), [docs/specs/admin.md](docs/specs/admin.md) (этап 4), [docs/specs/tokens.md](docs/specs/tokens.md) (этап 5), [docs/specs/long-term-memory.md](docs/specs/long-term-memory.md) (этап 6), [docs/specs/token-accuracy.md](docs/specs/token-accuracy.md) (этап 7).

## Быстрый запуск

```bash
npm ci
npx playwright install chromium
npm run dev
```

Чат откроется на http://localhost:8787, админка — на http://localhost:8787/admin. Модель отвечает локально, только если выполнен `npx wrangler login` (тратится квота аккаунта); иначе чат отвечает «AI assistant is unavailable». Подробности: [docs/SETUP.md](docs/SETUP.md).

## Команды

| Команда | Что делает |
| --- | --- |
| `npm run dev` | локальный запуск воркера |
| `npm run check` | контракты, индекс правил, линтеры, архитектурные правила, модульные тесты |
| `npm run test:acceptance` | приёмочные тесты AC-NN в браузере (десктоп и телефон) |
| `npm run generate:contracts` | пересоздать Zod-схемы из контрактов `src/contracts/http/` и `src/contracts/llm/` |
| `npm run format` | отформатировать код |

## Документы

- Архитектура, C4, DFD: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
- Решения: [docs/adr/](docs/adr/)
- Модель, промпт, память, лимиты: [docs/AI.md](docs/AI.md)
- Персональные данные: [docs/PRIVACY.md](docs/PRIVACY.md)
- Контракт API: [src/contracts/http/simplegram.openapi.yaml](src/contracts/http/simplegram.openapi.yaml)
- Угрозы: [docs/REGISTERS.md](docs/REGISTERS.md)
- Ограничения: [docs/LIMITATIONS.md](docs/LIMITATIONS.md)
- Воркер: [src/workers/simplegram/README.md](src/workers/simplegram/README.md)

## Сторонние материалы

Built with Llama. Токенизатор считает токены по словарю Llama 4 (`tokenizer.model` из [meta-llama/llama-models](https://github.com/meta-llama/llama-models), ADR-0007). Словарь и таблица из него лежат в [src/platform/tokenizer/vendor/llama4/](src/platform/tokenizer/vendor/llama4/) вместе с текстом [Llama 4 Community License](src/platform/tokenizer/vendor/llama4/LICENSE) и [NOTICE](src/platform/tokenizer/vendor/llama4/NOTICE). Пересобрать таблицу: `node scripts/build-tokenizer-table.js`.
