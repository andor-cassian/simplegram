# simplegram

Простой публичный веб-чат на Cloudflare Workers. Учебный проект курса по AI-инженерии: всё построено через Claude Code по правилам из `CLAUDE.md`.

## Назначение

- **Проблема:** нужен минимальный, но настоящий веб-чат, на котором можно проверить весь путь от браузера до Cloudflare и автоматический выпуск через GitHub Actions.
- **Пользователи:** любой, у кого есть ссылка. Входа нет.
- **Границы:** переписка не хранится, после обновления страницы лента пуста.
- **Ограничения:** бесплатные тарифы Cloudflare и GitHub, без собственного домена.

## Функциональность

1. **Этап 1 (готов):** чат с ответом «Received», дневная и ночная тема. Спецификация: [docs/specs/web-chat.md](docs/specs/web-chat.md).
2. **Этап 2:** ответ модели Llama 4 Scout через Workers AI, каждый запрос независим.

## Быстрый запуск

```bash
npm ci
npx playwright install chromium
npm run dev
```

Чат откроется на http://localhost:8787. Подробности: [docs/SETUP.md](docs/SETUP.md).

## Команды

| Команда | Что делает |
| --- | --- |
| `npm run dev` | локальный запуск воркера |
| `npm run check` | контракты, индекс правил, линтеры, архитектурные правила, модульные тесты |
| `npm run test:acceptance` | приёмочные тесты AC-NN в браузере (десктоп и телефон) |
| `npm run generate:contracts` | пересоздать Zod-схемы из OpenAPI-контракта |
| `npm run format` | отформатировать код |

## Документы

- Архитектура, C4, DFD: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
- Решения: [docs/adr/](docs/adr/)
- Контракт API: [src/contracts/http/simplegram.openapi.yaml](src/contracts/http/simplegram.openapi.yaml)
- Угрозы: [docs/REGISTERS.md](docs/REGISTERS.md)
- Ограничения: [docs/LIMITATIONS.md](docs/LIMITATIONS.md)
- Воркер: [src/workers/simplegram/README.md](src/workers/simplegram/README.md)
