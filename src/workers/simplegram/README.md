# Воркер stellargram

Единственный воркер проекта (ADR-0001). Отдаёт страницы чата и админки и обслуживает API.

- Адрес: `https://stellargram.beta-centauri.workers.dev`
- Конфигурация: [wrangler.toml](wrangler.toml)

## Маршруты

| Маршрут | Кто обслуживает | Что |
| --- | --- | --- |
| `GET /` | `features/accounts/api/pages.js` | без сессии `login.html`, с сессией страница чата |
| `GET /admin` | `features/accounts/api/pages.js` | админу — админка, `noindex`; остальным — переход на `/` |
| `GET /admin/chats` | `features/accounts/api/pages.js` | админу — чаты пользователей; остальным — переход на `/` |
| `GET /admin/statistics` | `features/accounts/api/pages.js` | админу — статистика; остальным — переход на `/` |
| `GET /admin/documents` | `features/accounts/api/pages.js` | админу — документы; остальным — переход на `/` |
| `GET /privacy` | Static Assets | текст о данных, без входа |
| `GET /auth/google/login`, `/auth/google/callback` | `features/accounts/api/login.js` | вход через Google (ADR-0016) |
| `/styles/*`, `/scripts/*`, `/i18n/*` | Static Assets из `public/` | файлы страниц |
| `GET /api/v1/me`, `POST /api/v1/auth/logout` | `features/accounts/api/account.js` | кто вошёл и какой чат открыть; выход |
| `POST /api/v1/messages` | `platform/rate-limit.js`, затем `features/web-chat/api/send-message.js` | ответ модели в разговоре; без `conversationId` создаёт разговор |
| `GET /api/v1/conversations/{id}/messages` | `features/web-chat/api/conversations.js` | история разговора, до 100 пар |
| `DELETE /api/v1/conversations/{id}` | `features/web-chat/api/conversations.js` | удаление своего разговора |
| `GET /api/v1/settings` | `platform/rate-limit.js` (`SETTINGS_READ_RATE_LIMITER`), затем `features/settings/api/admin-settings.js` | длина сообщения и срок хранения для страницы чата |
| `GET /api/v1/admin/settings` | `platform/rate-limit.js` (`SETTINGS_READ_RATE_LIMITER`), затем `features/settings/api/admin-settings.js` | настройки, границы, значения по умолчанию, журнал; только админу |
| `GET /api/v1/admin/token-accuracy` | `platform/rate-limit.js` (`SETTINGS_READ_RATE_LIMITER`), затем `features/settings/api/admin-settings.js` | точность подсчёта токенов: коэффициенты по последним 100 образцам (ADR-0009) |
| `PUT /api/v1/admin/settings` | `platform/rate-limit.js` (`SETTINGS_RATE_LIMITER`), затем `features/settings/api/admin-settings.js` | сохранение с проверкой версии, 409 при конфликте |
| `POST /api/v1/admin/users/search`, `GET /api/v1/admin/users/{id}/conversations`, `DELETE /api/v1/admin/users/{id}` | `features/user-chats/api/user-chats.js` | поиск пользователей, их чаты, удаление пользователя; только админу |
| `GET /api/v1/admin/conversations/{id}/messages`, `DELETE /api/v1/admin/conversations/{id}` | `features/user-chats/api/user-chats.js` | чтение и удаление чата пользователя; только админу |
| `GET /api/v1/admin/statistics/days`, `/days/{day}`, `/days/{day}/calls`, `/calls/{callId}` | `features/statistics/api/statistics.js` | расход по дням, день, вызовы дня, текст вызова; только админу |
| `GET`, `POST /api/v1/admin/documents`, `GET`, `DELETE /{id}`, `POST /{id}/process`, `PUT /chunking` | `features/documents/api/documents.js` | документы для поиска: список, загрузка, чтение, удаление, повтор обработки, параметры разбиения; только админу. Сам поиск — `features/documents/adapters/document-search.js`, его вызывает `POST /api/v1/messages` |

Контракт: [src/contracts/http/simplegram.openapi.yaml](../../contracts/http/simplegram.openapi.yaml). Заголовки безопасности страниц (CSP и др.) и `X-Robots-Tag` для `/admin` заданы в `public/_headers`.

## Bindings

| Имя | Тип | Зачем |
| --- | --- | --- |
| `ASSETS` | Static Assets | файлы интерфейса |
| `AI` | Workers AI | ответ модели (ADR-0004) |
| `MESSAGE_RATE_LIMITER` | Rate Limiting, 10 за 60 с | ограничение частоты по пользователю (ADR-0002, FR-189) |
| `CONVERSATIONS` | Durable Object `Conversation` (SQLite), миграция `v1` | разговор: сводка, окно, протокол пар, факты, индекс поиска, будильник сжатия и удаления (ADR-0005, ADR-0008, ADR-0013) |
| `SETTINGS` | Durable Object `Settings` (SQLite), миграция `v2` | настройки и промпты, журнал изменений, образцы точности подсчёта; один объект `global` (ADR-0006, ADR-0009) |
| `SETTINGS_RATE_LIMITER` | Rate Limiting, 10 за 60 с | частота сохранений настроек по IP (FR-39) |
| `SETTINGS_READ_RATE_LIMITER` | Rate Limiting, 60 за 60 с | частота чтений настроек по IP, общая на три адреса (FR-126) |
| `ACCOUNTS` | Durable Object `Accounts` (SQLite), миграция `v3` | пользователи, сессии, владельцы разговоров, счётчик за день; один объект `global` (ADR-0016) |
| `STATISTICS` | Durable Object `Statistics` (SQLite), миграция `v4` | вызовы модели без текстов, 30 дней; один объект `global` (ADR-0017) |
| `DOCUMENT_PROCESSORS` | Durable Object `DocumentProcessor` (SQLite), миграция `v5` | обработка документа в фоне; один объект на версию документа (ADR-0019) |
| `DOCUMENTS` | D1 `stellargram-documents`, таблицы — `migrations/` | тексты документов, чанки, индекс FTS5, параметры разбиения (ADR-0019) |
| `DOCUMENT_VECTORS` | Vectorize `stellargram-documents`, 1 024 измерения, cosine | векторы чанков (ADR-0019) |
| `LOGIN_RATE_LIMITER` | Rate Limiting, 20 за 60 с | возвраты со страницы Google по IP (TM-043) |

Секреты (передаёт `deploy.yml`): `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `ADMIN_EMAILS`, `CHECK_TOKEN`.

Промпты из `src/prompts/` подключаются как текстовые модули правилом `[[rules]]` и служат значениями по умолчанию. Таблица словаря токенизатора `src/platform/tokenizer/vendor/llama4/tokenizer-table.bin` подключается правилом `Data` как `ArrayBuffer` (ADR-0007). Она строится из `tokenizer.model` Meta (`meta-llama/llama-models`, `models/llama4/tokenizer.model`, SHA-256 `d0bdbaf59b0762c8c807617e2d8ea51420eb1b1de266df2495be755c8e0ed6ed`) скриптом `scripts/build-tokenizer-table.js`; `npm run check` сверяет хеш словаря и таблицу, модульный тест — хеш таблицы (TM-025). Воркер со словарём — 6,4 МБ без сжатия (лимит 64 МБ, NFR-20).

## Данные

Воркер владеет хранилищем Durable Objects `Conversation` (ADR-0005): по объекту на разговор, таблицы SQLite (ADR-0008): `state` (строки `meta` — время последнего сообщения, сводка и её число токенов, счётчик; `window` — пары окна с числом токенов, по умолчанию до 4 000 токенов), `pairs` (все пары с числом токенов и ключом идемпотентности), `facts` (факты с видом и номерами пар-источников), `memory_index` (FTS5 по парам и фактам), `model_calls` (промпты и ответы вызовов модели, ADR-0017). Разговоры этапов 3–5 хранились в ключах `meta`, `window`, `pair:<номер>` и переносятся в таблицы при первом обращении. Разговор удаляется через срок хранения из настроек (1–7 дней, по умолчанию 7) после последнего сообщения (`docs/PRIVACY.md`). Объект `Accounts` хранит учётные записи без переписки. Объект `Settings` хранит ключи `state` (версия, время, значения, промпты) и `changes` (20 последних изменений с прежними и новыми значениями, без IP), `tokenAccuracy` (100 последних образцов «грубая оценка, токенизатор, факт» — только числа, ADR-0009). Документы лежат в D1 (`documents`, `chunks`, `chunks_index`, `chunking`), их векторы — в Vectorize (ADR-0019). KV и R2 нет. Текст, ответы, сводка и идентификатор разговора не журналируются, IP-адрес только передаётся в Rate Limiting. В журнал попадают `requestId`, путь (идентификатор заменён на `:id`), код ответа, время, длины, шаг памяти, модель, токены, число попыток и исход (`docs/AI.md`).

## Устройство интерфейса

| Файл | Ответственность |
| --- | --- |
| `public/styles/tokens.css` | design tokens обеих тем |
| `public/i18n/en.js` | все тексты интерфейса |
| `public/scripts/theme-init.js` | тема до первой отрисовки |
| `public/scripts/theme.js` | переключатель темы |
| `public/scripts/chat-state.js` | состояние ленты: сообщения, загрузка истории, ключ идемпотентности сообщения |
| `public/login.html`, `public/scripts/login.js`, `public/styles/login.css` | страница входа |
| `public/i18n/account-en.js` | тексты входа и шапки |
| `public/scripts/account-api.js` | кто вошёл, выход |
| `public/scripts/account-header.js` | имя, Sign out, меню админа ⚙ |
| `public/scripts/draft.js` | неотправленный текст на время повторного входа |
| `public/scripts/send-queue.js` | очередь отправки: по одному сообщению |
| `public/scripts/chat-view.js` | отрисовка: сообщения, метка «AI», индикатор «AI is typing…», ошибки, строки состояния истории, New chat |
| `public/scripts/api-client.js` | запросы к API (сообщение, история), тайм-аут 45 с, причины отказа |
| `public/scripts/main.js` | связывает части; длина сообщения и срок хранения из `GET /api/v1/settings` |
| `public/admin.html`, `public/styles/admin.css` | страница админки |
| `public/i18n/admin-en.js` | тексты админки |
| `public/scripts/admin/admin-api.js` | загрузка и сохранение настроек, причины отказа |
| `public/scripts/admin/admin-form.js` | поля параметров и промптов, ошибки у полей |
| `public/scripts/admin/admin-view.js` | параметры только для чтения, журнал изменений, оценка стоимости |
| `public/scripts/admin/cost-estimate.js` | верхняя оценка нейронов на сообщение |
| `public/scripts/admin/admin-main.js` | связывает части админки, подтверждение при уходе с несохранёнными правками |
| `public/admin/chats.html`, `public/styles/user-chats.css`, `public/i18n/user-chats-en.js` | страница чатов пользователей и её тексты |
| `public/scripts/admin/user-chats-api.js`, `user-chats-view.js`, `user-chats-main.js` | запросы, отрисовка и связь частей этой страницы |
| `public/admin/statistics.html`, `public/styles/statistics.css`, `public/i18n/statistics-en.js` | страница статистики и её тексты |
| `public/scripts/admin/statistics-api.js`, `statistics-view.js`, `statistics-main.js` | запросы, отрисовка и связь частей этой страницы |
| `public/admin/documents.html`, `public/styles/documents.css`, `public/i18n/documents-en.js` | страница документов и её тексты |
| `public/scripts/admin/documents-api.js`, `documents-view.js`, `documents-upload.js`, `documents-chunking.js`, `documents-main.js` | запросы, отрисовка, загрузка файлов, параметры разбиения и связь частей этой страницы |
| `public/scripts/admin/admin-request.js`, `list-views.js` | общее для чатов пользователей, статистики и документов: запрос, загрузка вида, кнопки списка |
| `public/privacy.html`, `public/scripts/privacy.js` | страница о данных |

Модульные тесты страницы (`*.test.js`) лежат рядом со скриптами и не выкладываются на сайт: `public/.assetsignore`.
