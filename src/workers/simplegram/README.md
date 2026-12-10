# Воркер simplegram

Единственный воркер проекта (ADR-0001). Отдаёт страницу чата и обслуживает API.

- Адрес: `https://simplegram.<аккаунт>.workers.dev`
- Конфигурация: [wrangler.toml](wrangler.toml)

## Маршруты

| Маршрут | Кто обслуживает | Что |
| --- | --- | --- |
| `GET /`, `/styles/*`, `/scripts/*`, `/i18n/*` | Static Assets из `public/` | страница чата |
| `POST /api/v1/messages` | `platform/rate-limit.js`, затем `features/web-chat/api/send-message.js` | ответ модели в разговоре; без `conversationId` создаёт разговор |
| `GET /api/v1/conversations/{id}/messages` | `features/web-chat/api/conversations.js` | история разговора, до 100 пар |
| `DELETE /api/v1/conversations/{id}` | `features/web-chat/api/conversations.js` | New chat: удаление разговора |

Контракт: [src/contracts/http/simplegram.openapi.yaml](../../contracts/http/simplegram.openapi.yaml). Заголовки безопасности страницы (CSP и др.) заданы в `public/_headers`.

## Bindings

| Имя | Тип | Зачем |
| --- | --- | --- |
| `ASSETS` | Static Assets | файлы интерфейса |
| `AI` | Workers AI | ответ модели (ADR-0004) |
| `MESSAGE_RATE_LIMITER` | Rate Limiting, 10 за 60 с | ограничение частоты по IP (ADR-0002) |
| `CONVERSATIONS` | Durable Object `Conversation` (SQLite), миграция `v1` | разговор: сводка, окно, история, будильник удаления (ADR-0005) |

Промпты из `src/prompts/` подключаются как текстовые модули правилом `[[rules]]`.

## Данные

Воркер владеет хранилищем Durable Objects `Conversation` (ADR-0005): по объекту на разговор, ключи `meta` (время последнего сообщения, сводка, счётчики), `window` (до 10 пар), `pair:<номер>` (до 100 пар с ключом идемпотентности). Разговор удаляется через 7 дней после последнего сообщения или по New chat (`docs/PRIVACY.md`). D1, KV, R2 нет. Текст, ответы, сводка и идентификатор разговора не журналируются, IP-адрес только передаётся в Rate Limiting. В журнал попадают `requestId`, путь (идентификатор заменён на `:id`), код ответа, время, длины, шаг памяти, модель, токены, число попыток и исход (`docs/AI.md`).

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
| `public/scripts/main.js` | связывает части |

Модульные тесты страницы (`*.test.js`) лежат рядом со скриптами и не выкладываются на сайт: `public/.assetsignore`.
