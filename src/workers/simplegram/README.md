# Воркер simplegram

Единственный воркер проекта (ADR-0001). Отдаёт страницы чата и админки и обслуживает API.

- Адрес: `https://simplegram.<аккаунт>.workers.dev`
- Конфигурация: [wrangler.toml](wrangler.toml)

## Маршруты

| Маршрут | Кто обслуживает | Что |
| --- | --- | --- |
| `GET /`, `/styles/*`, `/scripts/*`, `/i18n/*` | Static Assets из `public/` | страница чата |
| `GET /admin` | Static Assets (`public/admin.html`) | страница админки, `noindex` |
| `POST /api/v1/messages` | `platform/rate-limit.js`, затем `features/web-chat/api/send-message.js` | ответ модели в разговоре; без `conversationId` создаёт разговор |
| `GET /api/v1/conversations/{id}/messages` | `features/web-chat/api/conversations.js` | история разговора, до 100 пар |
| `DELETE /api/v1/conversations/{id}` | `features/web-chat/api/conversations.js` | New chat: удаление разговора |
| `GET /api/v1/settings` | `platform/rate-limit.js` (`SETTINGS_READ_RATE_LIMITER`), затем `features/settings/api/admin-settings.js` | длина сообщения и срок хранения для страницы чата |
| `GET /api/v1/admin/settings` | `platform/rate-limit.js` (`SETTINGS_READ_RATE_LIMITER`), затем `features/settings/api/admin-settings.js` | настройки, границы, значения по умолчанию, журнал; без входа до ДЗ 3, раздел 3 |
| `GET /api/v1/admin/token-accuracy` | `platform/rate-limit.js` (`SETTINGS_READ_RATE_LIMITER`), затем `features/settings/api/admin-settings.js` | точность подсчёта токенов: коэффициенты по последним 100 образцам (ADR-0009) |
| `PUT /api/v1/admin/settings` | `platform/rate-limit.js` (`SETTINGS_RATE_LIMITER`), затем `features/settings/api/admin-settings.js` | сохранение с проверкой версии, 409 при конфликте |

Контракт: [src/contracts/http/simplegram.openapi.yaml](../../contracts/http/simplegram.openapi.yaml). Заголовки безопасности страниц (CSP и др.) и `X-Robots-Tag` для `/admin` заданы в `public/_headers`.

## Bindings

| Имя | Тип | Зачем |
| --- | --- | --- |
| `ASSETS` | Static Assets | файлы интерфейса |
| `AI` | Workers AI | ответ модели (ADR-0004) |
| `MESSAGE_RATE_LIMITER` | Rate Limiting, 10 за 60 с | ограничение частоты по IP (ADR-0002) |
| `CONVERSATIONS` | Durable Object `Conversation` (SQLite), миграция `v1` | разговор: сводка, окно, протокол пар, факты, индекс поиска, будильник сжатия и удаления (ADR-0005, ADR-0008, ADR-0013) |
| `SETTINGS` | Durable Object `Settings` (SQLite), миграция `v2` | настройки и промпты, журнал изменений, образцы точности подсчёта; один объект `global` (ADR-0006, ADR-0009) |
| `SETTINGS_RATE_LIMITER` | Rate Limiting, 10 за 60 с | частота сохранений настроек по IP (FR-39) |
| `SETTINGS_READ_RATE_LIMITER` | Rate Limiting, 60 за 60 с | частота чтений настроек по IP, общая на три адреса (FR-126) |

Промпты из `src/prompts/` подключаются как текстовые модули правилом `[[rules]]` и служат значениями по умолчанию. Таблица словаря токенизатора `src/platform/tokenizer/vendor/llama4/tokenizer-table.bin` подключается правилом `Data` как `ArrayBuffer` (ADR-0007). Она строится из `tokenizer.model` Meta (`meta-llama/llama-models`, `models/llama4/tokenizer.model`, SHA-256 `d0bdbaf59b0762c8c807617e2d8ea51420eb1b1de266df2495be755c8e0ed6ed`) скриптом `scripts/build-tokenizer-table.js`; `npm run check` сверяет хеш словаря и таблицу, модульный тест — хеш таблицы (TM-025). Воркер со словарём — 6,4 МБ без сжатия (лимит 64 МБ, NFR-20).

## Данные

Воркер владеет хранилищем Durable Objects `Conversation` (ADR-0005): по объекту на разговор, таблицы SQLite (ADR-0008): `state` (строки `meta` — время последнего сообщения, сводка и её число токенов, счётчик; `window` — пары окна с числом токенов, по умолчанию до 4 000 токенов), `pairs` (все пары с числом токенов и ключом идемпотентности), `facts` (факты с видом и номерами пар-источников), `memory_index` (FTS5 по парам и фактам). Разговоры этапов 3–5 хранились в ключах `meta`, `window`, `pair:<номер>` и переносятся в таблицы при первом обращении. Разговор удаляется через срок хранения из настроек (1–7 дней, по умолчанию 7) после последнего сообщения или по New chat (`docs/PRIVACY.md`). Объект `Settings` хранит ключи `state` (версия, время, значения, промпты) и `changes` (20 последних изменений с прежними и новыми значениями, без IP), `tokenAccuracy` (100 последних образцов «грубая оценка, токенизатор, факт» — только числа, ADR-0009). D1, KV, R2 нет. Текст, ответы, сводка и идентификатор разговора не журналируются, IP-адрес только передаётся в Rate Limiting. В журнал попадают `requestId`, путь (идентификатор заменён на `:id`), код ответа, время, длины, шаг памяти, модель, токены, число попыток и исход (`docs/AI.md`).

## Устройство интерфейса

| Файл | Ответственность |
| --- | --- |
| `public/styles/tokens.css` | design tokens обеих тем |
| `public/i18n/en.js` | все тексты интерфейса |
| `public/scripts/theme-init.js` | тема до первой отрисовки |
| `public/scripts/theme.js` | переключатель темы |
| `public/scripts/chat-state.js` | состояние ленты: сообщения, загрузка истории, ключ идемпотентности сообщения |
| `public/scripts/conversation-storage.js` | идентификатор разговора в localStorage, при запрете хранилища — в памяти страницы |
| `public/scripts/send-queue.js` | очередь отправки: по одному сообщению |
| `public/scripts/chat-view.js` | отрисовка: сообщения, метка «AI», индикатор «AI is typing…», ошибки, строки состояния истории, New chat |
| `public/scripts/api-client.js` | запросы к API (сообщение, история, удаление), тайм-аут 45 с, причины отказа |
| `public/scripts/main.js` | связывает части; длина сообщения и срок хранения из `GET /api/v1/settings` |
| `public/admin.html`, `public/styles/admin.css` | страница админки |
| `public/i18n/admin-en.js` | тексты админки |
| `public/scripts/admin/admin-api.js` | загрузка и сохранение настроек, причины отказа |
| `public/scripts/admin/admin-form.js` | поля параметров и промптов, ошибки у полей |
| `public/scripts/admin/admin-view.js` | параметры только для чтения, журнал изменений, оценка стоимости |
| `public/scripts/admin/cost-estimate.js` | верхняя оценка нейронов на сообщение |
| `public/scripts/admin/admin-main.js` | связывает части админки, подтверждение при уходе с несохранёнными правками |

Модульные тесты страницы (`*.test.js`) лежат рядом со скриптами и не выкладываются на сайт: `public/.assetsignore`.
