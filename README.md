# simplegram

Простой веб-чат со входом через Google на Cloudflare Workers: отвечает модель Llama 4 Scout, gpt-oss-20b или Gemma 4 26B (выбор в админке) и помнит разговор. Учебный проект курса по AI-инженерии, построен по правилам из `CLAUDE.md`.

## Назначение

- **Проблема:** нужен минимальный, но настоящий веб-чат, на котором можно проверить весь путь от браузера до Cloudflare и автоматический выпуск через GitHub Actions.
- **Пользователи:** любой с аккаунтом Google. Админ — по списку почт.
- **Границы:** у каждого пользователя до трёх открытых чатов во вкладках, они видны с любого его устройства; разговор хранится на сервере до 7 дней после последнего сообщения (срок задаётся в админке), закрытый чат пользователю недоступен, но остаётся в админке до конца срока; старые сообщения модель помнит по сводке. Админка `/admin` и чаты пользователей `/admin/chats`, статистика `/admin/statistics`, документы `/admin/documents` — только для админа.
- **Ограничения:** бесплатные тарифы Cloudflare и GitHub (около 200 ответов модели в сутки), без собственного домена.

## Функциональность

1. **Этап 1 (готов):** чат с ответом «Received», дневная и ночная тема.
2. **Этап 2 (готов):** ответ модели Llama 4 Scout через Workers AI, каждый запрос независим; метка «AI», ограничение 10 сообщений в минуту.
3. **Этап 3 (готов):** память чата — разговор в Durable Object, скользящее окно до 10 пар, сводка старых пар (фолд), компактинг при превышении бюджета 12 000 символов; разговор восстанавливается после обновления страницы, кнопка New chat, удаление через 7 дней.
4. **Этап 4 (готов):** админка `/admin` — параметры памяти, длина сообщения, срок хранения, параметры модели и все три промпта меняются без выпуска; сброс к значениям из репозитория, оценка стоимости, журнал 20 изменений. С 2026-12-27 — только для админа (ADR-0016).
5. **Этап 5 (готов):** лимиты памяти в токенах модели — свой токенизатор Llama 4: бюджет промпта 8 000, окно 4 000, сводка 500, сообщение 400 токенов; понятная ошибка для слишком длинного сообщения, длины промптов в токенах в админке, оценка токенов рядом с фактом в журнале (ADR-0007).
6. **Этап 6 (готов):** долговременная память — разговор хранится целиком, модель при сводке выделяет факты, перед каждым ответом поиск FTS5 по словам вопроса добавляет найденные факты и старые пары блоком «Из памяти»; лимит подгрузки в админке (ADR-0008).
7. **Этап 7 (готов):** точность подсчёта токенов — на каждом ответе грубая оценка, токенизатор и факт Workers AI `usage.prompt_tokens`; последние 100 образцов и коэффициенты в блоке админки «Token accuracy», предупреждение в журнале при расхождении больше порога; к бюджету не применяются (ADR-0009).
8. **Этап 8 (готов):** раннее сжатие — фолд, когда промпт заполнен больше порога (60 % бюджета, настраивается 50–70 %) или окно больше своего бюджета; окно после фолда 1 500 токенов; в админке распределение бюджета по частям и частота сводки; проверка качества сводки на настоящей модели — 6 из 6 (ADR-0010).
9. **Этап 9 (готов):** закреплённые факты — после каждого ответа отдельный вызов модели в фоне выделяет факты о посетителе (имя, предпочтения, ограничения, требования, решения, детали) и помечает устаревшие; новейшие факты в пределах 300 токенов стоят в каждом промпте ответа; части контекста — сообщения в тегах `<pinned_facts>`, `<conversation_summary>`, `<recalled>`; бюджет фактов и промпт извлечения в админке; проверка промпта на настоящей модели — 22 из 23 (ADR-0011).
10. **Этап 10 (готов):** агентный цикл — модель сама ищет в прежних сообщениях и фактах инструментом `search_history` (до 2 поисков на сообщение, 0–3 в админке, общий бюджет результатов 500 токенов, срок 25 с) вместо автоматического блока «Из памяти»; у сообщений и фактов есть время; проверка на настоящей модели — [docs/evals/llama-4-scout/history-search.md](docs/evals/llama-4-scout/history-search.md) (ADR-0012).
11. **Выбор модели ответа (готов):** в админке включается Llama 4 Scout, gpt-oss-20b или Gemma 4 26B, у каждой свои настройки; разговор остаётся на своей модели, её название видно у ответа (ADR-0015).
12. **Вход через Google:** свои чаты, выход, меню админа ⚙, 30 сообщений в сутки на пользователя (ADR-0016).
13. **Ответы по документам (ДЗ 7):** админ загружает документы, чат отвечает по ним на вопросы о сериале Andor и кораблях Star Wars; гибридный поиск перед ответом и инструмент `search_documents` (ADR-0018, ADR-0019).

Спецификации: [docs/specs/name-search.md](docs/specs/name-search.md) (поиск по именам), [docs/specs/follow-up-search.md](docs/specs/follow-up-search.md) (поиск по уточнению), [docs/specs/chat-tabs.md](docs/specs/chat-tabs.md) (вкладки чатов), [docs/specs/document-answers.md](docs/specs/document-answers.md) (ответы по документам), [docs/specs/manage-documents.md](docs/specs/manage-documents.md) (загрузка документов), [docs/specs/statistics.md](docs/specs/statistics.md) (статистика вызовов модели), [docs/specs/user-chats.md](docs/specs/user-chats.md) (чаты пользователей в админке), [docs/specs/google-login.md](docs/specs/google-login.md) (вход), [docs/specs/aurebesh.md](docs/specs/aurebesh.md) (буквы Aurebesh), [docs/specs/reply-model.md](docs/specs/reply-model.md) (выбор модели), [docs/specs/web-chat.md](docs/specs/web-chat.md) (этапы 1–3), [docs/specs/admin.md](docs/specs/admin.md) (этап 4), [docs/specs/tokens.md](docs/specs/tokens.md) (этап 5), [docs/specs/long-term-memory.md](docs/specs/long-term-memory.md) (этап 6), [docs/specs/token-accuracy.md](docs/specs/token-accuracy.md) (этап 7), [docs/specs/early-compression.md](docs/specs/early-compression.md) (этап 8), [docs/specs/pinned-facts.md](docs/specs/pinned-facts.md) (этап 9), [docs/specs/agent-loop.md](docs/specs/agent-loop.md) (этап 10), [docs/specs/background-compression.md](docs/specs/background-compression.md) (сжатие в фоне), [docs/specs/answer-language.md](docs/specs/answer-language.md) (язык ответа).

## Быстрый запуск

```bash
npm ci
npx playwright install chromium
npm run dev:offline
```

Чат откроется на http://localhost:8787, админка — на http://localhost:8787/admin. Вход локально — через подставной Google. Модель отвечает только в `npm run dev` и если выполнен `npx wrangler login` (тратится квота аккаунта); иначе чат отвечает «AI assistant is unavailable». Подробности: [docs/SETUP.md](docs/SETUP.md).

## Команды

| Команда | Что делает |
| --- | --- |
| `npm run dev` | локальный запуск с настоящей моделью |
| `npm run dev:offline` | локальный запуск без модели и нейронов |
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
