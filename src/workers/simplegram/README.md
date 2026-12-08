# Воркер simplegram

Единственный воркер проекта (ADR-0001). Отдаёт страницу чата и обслуживает API.

- Адрес: `https://simplegram.<аккаунт>.workers.dev`
- Конфигурация: [wrangler.toml](wrangler.toml)

## Маршруты

| Маршрут | Кто обслуживает | Что |
| --- | --- | --- |
| `GET /`, `/styles/*`, `/scripts/*`, `/i18n/*` | Static Assets из `public/` | страница чата |
| `POST /api/v1/messages` | `platform/rate-limit.js`, затем `features/web-chat/api/send-message.js` | ответ модели Llama 4 Scout на одно сообщение |

Контракт: [src/contracts/http/simplegram.openapi.yaml](../../contracts/http/simplegram.openapi.yaml). Заголовки безопасности страницы (CSP и др.) заданы в `public/_headers`.

## Bindings

| Имя | Тип | Зачем |
| --- | --- | --- |
| `ASSETS` | Static Assets | файлы интерфейса |
| `AI` | Workers AI | ответ модели (ADR-0004) |
| `MESSAGE_RATE_LIMITER` | Rate Limiting, 10 за 60 с | ограничение частоты по IP (ADR-0002) |

Промпты из `src/prompts/` подключаются как текстовые модули правилом `[[rules]]`.

## Данные

Воркер ничем не владеет: нет D1, KV, R2. Текст сообщений и ответы модели не сохраняются и не журналируются, IP-адрес только передаётся в Rate Limiting. В журнал попадают `requestId`, путь, код ответа, время, длина текста, модель, токены, число попыток и исход (`docs/AI.md`).

## Устройство интерфейса

| Файл | Ответственность |
| --- | --- |
| `public/styles/tokens.css` | design tokens обеих тем |
| `public/i18n/en.js` | все тексты интерфейса |
| `public/scripts/theme-init.js` | тема до первой отрисовки |
| `public/scripts/theme.js` | переключатель темы |
| `public/scripts/chat-state.js` | состояние ленты |
| `public/scripts/chat-view.js` | отрисовка: сообщения, метка «AI», индикатор «AI is typing…», ошибки |
| `public/scripts/api-client.js` | запросы к API, тайм-аут 30 с, причины отказа |
| `public/scripts/main.js` | связывает части |
