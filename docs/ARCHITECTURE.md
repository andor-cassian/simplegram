# Архитектура simplegram

Состояние: этап 1 (чат с ответом «Received»). Решения: `docs/adr/`. Спецификация: `docs/specs/web-chat.md`.

## C4. Уровень 1: контекст

Кто пользуется системой и с какими внешними системами она связана.

```mermaid
C4Context
  title simplegram: контекст системы
  Person(visitor, "Посетитель", "Открывает чат по ссылке, пишет сообщения")
  Person(engineer, "Инженер", "Утверждает изменения, выпускает новые версии")
  System(simplegram, "simplegram", "Публичный веб-чат на Cloudflare Workers")
  System_Ext(github, "GitHub", "Репозиторий, pull request, GitHub Actions")
  System_Ext(cloudflare, "Cloudflare", "Выполнение воркера, адрес workers.dev")

  Rel(visitor, simplegram, "Отправляет сообщения, получает ответ", "HTTPS")
  Rel(engineer, github, "Сливает pull request")
  Rel(github, cloudflare, "Выпускает новую версию воркера", "Wrangler, API-токен")
  Rel(cloudflare, simplegram, "Выполняет")
```

На этапе 2 добавится внешняя система Workers AI (модель Llama 4 Scout).

## C4. Уровень 2: контейнеры

Из каких частей состоит система.

```mermaid
C4Container
  title simplegram: контейнеры
  Person(visitor, "Посетитель")
  System_Boundary(sg, "simplegram") {
    Container(page, "Страница чата", "HTML, CSS, JavaScript", "Лента, поле ввода, переключатель темы. Переписка только в памяти вкладки")
    Container(worker, "Воркер simplegram", "Cloudflare Worker, Hono, Zod", "Отдаёт статические файлы и обслуживает POST /api/v1/messages")
    ContainerDb(theme, "Настройка темы", "localStorage браузера", "Только выбранная тема, без сообщений")
  }

  Rel(visitor, page, "Пишет и читает сообщения")
  Rel(page, worker, "Загружает страницу; отправляет сообщение", "HTTPS, JSON")
  Rel(page, theme, "Читает и сохраняет тему")
```

## Устройство воркера

```text
src/workers/simplegram/
  wrangler.toml          имя simplegram, assets = ./public
  index.js               Hono: маршруты и middleware (журнал, X-Request-Id, ошибки)
  README.md
  public/                интерфейс: index.html, styles/, scripts/, i18n/
  features/web-chat/
    api/                 обработчик POST /api/v1/messages: проверка ввода, ответ
    application/         сценарий «принять сообщение»
    domain/              правило: текст 1–1000 символов после обрезки пробелов
src/platform/            журнал JSON, ошибки RFC 9457, X-Request-Id
src/contracts/http/      simplegram.openapi.yaml
```

Запрос `POST /api/v1/messages` проходит: middleware → обработчик (Zod-схема из контракта) → сценарий → доменное правило → ответ `{ "reply": "Received" }`.

## DFD с границами доверия

```mermaid
flowchart LR
  subgraph B1[Граница 1: устройство посетителя]
    V((Посетитель)) --> P[Страница чата]
    P <--> LS[(localStorage: тема)]
  end
  subgraph B2[Граница 2: Cloudflare]
    W[Воркер simplegram]
    L[(Журналы Workers: без текста сообщений)]
    W --> L
  end
  subgraph B3[Граница 3: поставка]
    GH[GitHub Actions] -- API-токен из секретов --> CF[Cloudflare API]
  end
  P -- "HTTPS: текст сообщения" --> W
  W -- "HTTPS: Received или ошибка RFC 9457" --> P
  CF -- новая версия --> W
```

Персональные данные: только текст сообщения в потоке P → W. Он не сохраняется и не журналируется (NFR-04).
