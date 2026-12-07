# Воркер simplegram

Единственный воркер проекта (ADR-0001). Отдаёт страницу чата и обслуживает API.

- Адрес: `https://simplegram.<аккаунт>.workers.dev`
- Конфигурация: [wrangler.toml](wrangler.toml)

## Маршруты

| Маршрут | Кто обслуживает | Что |
| --- | --- | --- |
| `GET /`, `/styles/*`, `/scripts/*`, `/i18n/*` | Static Assets из `public/` | страница чата |
| `POST /api/v1/messages` | `features/web-chat/api/send-message.js` | принять сообщение, ответ `Received` |

Контракт: [src/contracts/http/simplegram.openapi.yaml](../../contracts/http/simplegram.openapi.yaml). Заголовки безопасности страницы (CSP и др.) заданы в `public/_headers`.

## Bindings

| Имя | Тип | Зачем |
| --- | --- | --- |
| `ASSETS` | Static Assets | файлы интерфейса |

## Данные

Воркер ничем не владеет: нет D1, KV, R2. Текст сообщений не сохраняется и не журналируется, в журнал попадают `requestId`, путь, код ответа, время и длина текста.

## Устройство интерфейса

| Файл | Ответственность |
| --- | --- |
| `public/styles/tokens.css` | design tokens обеих тем |
| `public/i18n/en.js` | все тексты интерфейса |
| `public/scripts/theme-init.js` | тема до первой отрисовки |
| `public/scripts/theme.js` | переключатель темы |
| `public/scripts/chat-state.js` | состояние ленты |
| `public/scripts/chat-view.js` | отрисовка |
| `public/scripts/api-client.js` | запросы к API |
| `public/scripts/main.js` | связывает части |
