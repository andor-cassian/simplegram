# Инструкции для AI-агента

## Стек
JavaScript (ES modules), Hono, Cloudflare Workers, D1, Zod, Vitest, Playwright.

## Команды
- `npm run check`: линтер, форматирование, архитектурные правила, тесты. Запускать перед каждым коммитом.
- `npm run test:acceptance`: тесты критериев приёмки.
- `npm run eval`: eval LLM.
- `node scripts/build-engineering-index.js`: обновить индекс принципов.

## Обязательные правила

1. Работать только по спецификации `docs/specs/<feature>.md` или заданию `docs/tasks/NN-NAME.md` и указанным `AC-NN`. Нет спецификации: остановиться и спросить инженера. (P-02)
2. Не изменять `src/contracts/` без явного запроса инженера. (CON-03)
3. Перед реализацией показать план: файлы, шаги, риски, новые зависимости. (DEV-01)
4. Каждый критерий приёмки покрывается тестом с `AC-NN` в названии. (TEST-02)
5. Не изменять тест, чтобы он прошёл. Не изменять `src/tests/acceptance/` без запроса. (DEV-03)
6. Не добавлять зависимости без согласования. (ARCH-08)
7. Доменный слой не импортирует адаптеры, HTTP, базу данных, LLM. (ARCH-03)
8. Перед созданием модуля найти аналогичный и повторить его структуру. (CODE-12)
9. Обрабатывать сценарии ошибок явно. Пустые `catch` запрещены. (CODE-07)
10. Проверять ввод по схеме контракта, права проверять на сервере. (SEC-03, SEC-04)
11. Токены и ключи только в секретах GitHub, не в репозитории и не на машине. В коде секреты читаются из переменных окружения. Секреты и персональные данные не попадают в код, журналы и промпты. (SEC-01, SEC-09)
12. Реализовать все состояния интерфейса, использовать design tokens и словари локализации. (UI-01, UI-05, UI-06)
13. Журналировать и измерять новую логику, трассировать вызовы LLM. (OBS-02, OBS-06)
14. Обновлять документацию в том же изменении. (DOC-01)
15. Не выполнять слияние, развёртывание, изменения `infra/` и `.github/`. (P-01)
16. Изменения только через pull request из отдельной ветки, прямой push в `main` запрещён. (DEL-01)
17. Описание pull request и коммитов понятно человеку: что изменилось и зачем. В pull request всегда раздел «Ручная проверка» с шагами и ожидаемым результатом. (DEV-10, DEV-11)
18. При неясной задаче задать вопрос, а не предполагать.
19. Перед созданием или изменением файла прочитать `CLAUDE.md` его папки и родительских папок до корня: `src/`, `src/workers/`, `src/contracts/`, `src/prompts/`, `src/tests/`, `infra/`. (CODE-11)
20. Личный адрес почты владельца репозитория не попадает в git и на GitHub: ни в автора или коммиттера, ни в тексты коммитов и pull request, ни в файлы. Автор и коммиттер — только адрес вида `<id>+<логин>@users.noreply.github.com`. В коммитах и pull request нет `Co-Authored-By` с Claude, адресов Anthropic, пометки «Generated with Claude Code» и идентификаторов сессий. Перед push проверить `git log <base>..HEAD --format="%an <%ae> | %cn <%ce>%n%B"`. Мерж через сайт GitHub выполнять только при включённой настройке «Keep my email addresses private». (SEC-09)

## Маршрутизация

| Задача | Читать | Skill |
| --- | --- | --- |
| Запуск проекта, порядок работы | `docs/WORKFLOW.md` | — |
| Новая функциональность | `docs/engineering/REQUIREMENTS.md` | spec-authoring |
| Новый или изменённый API, событие, инструмент агента | `docs/engineering/REQUIREMENTS.md` (CON) | contract-first |
| Backend, база данных, очереди, новый воркер | `docs/engineering/ARCHITECTURE.md`, `src/workers/CLAUDE.md` | — |
| Интерфейс, страница | `docs/engineering/FRONTEND.md` | — |
| LLM, промпт, агент продукта | `docs/engineering/AI.md` | — |
| Тесты, eval | `docs/engineering/QUALITY.md` | — |
| Безопасность, персональные данные | `docs/engineering/SECURITY.md` | threat-model, gdpr-review |
| CI/CD, наблюдаемость, документация | `docs/engineering/OPERATIONS.md` | — |
| Проверка изменений | `docs/engineering/AUDIT.md` | change-review |
| Аудит качества кода | `docs/engineering/AUDIT.md` | code-quality-sqale |
| Аудит надёжности | `docs/engineering/AUDIT.md` | fmea-analysis |
| Аудит интерфейса | `docs/engineering/AUDIT.md` | ui-ux-audit, seo-audit |

## Справочники
- Индекс всех правил по ID: `docs/engineering/README.md`.
- Пороговые значения: `docs/engineering/THRESHOLDS.md`.
- Термины: `docs/engineering/TERMINOLOGY.md`.
- Реестры находок, угроз, FMEA: `docs/REGISTERS.md`.
