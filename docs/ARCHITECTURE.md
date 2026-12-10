# Архитектура simplegram

Состояние: этап 2 (ответ модели Llama 4 Scout через Workers AI). Решения: `docs/adr/`. Спецификация: `docs/specs/web-chat.md`. Модель, промпт и лимиты: `docs/AI.md`.

## C4. Уровень 1: контекст

Кто пользуется системой и с какими внешними системами она связана.

```mermaid
C4Context
  title simplegram: контекст системы
  Person(visitor, "Посетитель", "Открывает чат по ссылке, пишет сообщения")
  Person(engineer, "Инженер", "Утверждает изменения, выпускает новые версии")
  System(simplegram, "simplegram", "Публичный веб-чат на Cloudflare Workers")
  System_Ext(workersai, "Workers AI", "Модель Llama 4 Scout, 10 000 нейронов в сутки на бесплатном тарифе")
  System_Ext(github, "GitHub", "Репозиторий, pull request, GitHub Actions")
  System_Ext(cloudflare, "Cloudflare", "Выполнение воркера, адрес workers.dev, Rate Limiting")

  Rel(visitor, simplegram, "Отправляет сообщения, получает ответ ИИ", "HTTPS")
  Rel(simplegram, workersai, "Системный промпт и одно сообщение → ответ JSON", "привязка AI")
  Rel(engineer, github, "Мержит pull request")
  Rel(github, cloudflare, "Выпускает новую версию воркера", "Wrangler, API-токен")
  Rel(cloudflare, simplegram, "Выполняет")
```

## C4. Уровень 2: контейнеры

Из каких частей состоит система.

```mermaid
C4Container
  title simplegram: контейнеры
  Person(visitor, "Посетитель")
  System_Ext(workersai, "Workers AI", "@cf/meta/llama-4-scout-17b-16e-instruct")
  System_Boundary(sg, "simplegram") {
    Container(page, "Страница чата", "HTML, CSS, JavaScript", "Лента, метка AI, индикатор ожидания, переключатель темы. Переписка только в памяти вкладки")
    Container(worker, "Воркер simplegram", "Cloudflare Worker, Hono, Zod", "Отдаёт статические файлы и обслуживает POST /api/v1/messages")
    ContainerDb(limiter, "Счётчик частоты", "Workers Rate Limiting", "10 запросов за 60 с на IP-адрес, живёт около минуты")
    ContainerDb(theme, "Настройка темы", "localStorage браузера", "Только выбранная тема, без сообщений")
  }

  Rel(visitor, page, "Пишет и читает сообщения")
  Rel(page, worker, "Загружает страницу; отправляет сообщение", "HTTPS, JSON")
  Rel(worker, limiter, "Проверяет частоту по IP до вызова модели")
  Rel(worker, workersai, "Запрашивает ответ, тайм-аут 20 с", "привязка AI")
  Rel(page, theme, "Читает и сохраняет тему")
```

## Устройство воркера

```text
src/workers/simplegram/
  wrangler.toml          имя simplegram, assets, привязки AI и MESSAGE_RATE_LIMITER, промпты как текст
  index.js               Hono: маршруты и middleware (журнал, X-Request-Id, частота, ошибки)
  README.md
  public/                интерфейс: index.html, styles/, scripts/, i18n/
  features/web-chat/
    api/                 обработчик POST /api/v1/messages: проверка ввода, коды ошибок, журнал
    application/         сценарий «ответить на сообщение»: вызов модели, проверка схемой, повтор
    adapters/            Workers AI: модель и параметры, системный промпт, тайм-аут
    domain/              правило: текст 1–1000 символов после обрезки пробелов
src/platform/            журнал JSON, ошибки RFC 9457, X-Request-Id, ограничение частоты
src/prompts/web-chat/    system.md — системный промпт
src/contracts/http/      simplegram.openapi.yaml
src/contracts/llm/       chat-reply.schema.json — structured output модели
```

Запрос `POST /api/v1/messages` проходит:

1. `requestContext` — `X-Request-Id`, журнал запроса.
2. `rateLimit` — 10 запросов за 60 с с одного IP, иначе 429 RATE_LIMITED (ADR-0002).
3. Обработчик — размер и тип тела, Zod-схема из контракта.
4. Сценарий `replyToMessage` — доменное правило, вызов модели через адаптер, проверка ответа схемой `chat-reply`, один повтор.
5. Ответ `{ "reply": "<ответ модели>" }`, либо 503 MODEL_UNAVAILABLE, либо 502 MODEL_BAD_OUTPUT.

## DFD с границами доверия

```mermaid
flowchart LR
  subgraph B1[Граница 1: устройство посетителя]
    V((Посетитель)) --> P[Страница чата]
    P <--> LS[(localStorage: тема)]
  end
  subgraph B2[Граница 2: воркер на Cloudflare]
    W[Воркер simplegram]
    L[(Журналы Workers: без текста, ответа и IP)]
    RL[(Rate Limiting: IP около минуты)]
    W --> L
    W --> RL
  end
  subgraph B3[Граница 3: Workers AI]
    AI[Llama 4 Scout]
  end
  subgraph B4[Граница 4: поставка]
    GH[GitHub Actions] -- API-токен из секретов --> CF[Cloudflare API]
  end
  P -- "HTTPS: текст сообщения" --> W
  W -- "системный промпт + текст" --> AI
  AI -- "JSON reply: недоверенные данные" --> W
  W -- "HTTPS: ответ или ошибка RFC 9457" --> P
  CF -- новая версия --> W
```

Персональные данные: текст сообщения в потоках P → W → AI и IP-адрес в потоке W → RL. Текст и ответ не сохраняются и не журналируются (NFR-04), IP-адрес не журналируется (PRV-001). Ответ модели считается недоверенным: проверяется схемой и выводится только как текст (AI-12, TM-008).

### DFD этапа 3: память чата

```mermaid
flowchart LR
  subgraph B1[Граница 1: устройство посетителя]
    V((Посетитель)) --> P[Страница чата]
    P <--> LS[(localStorage: тема, id разговора)]
  end
  subgraph B2[Граница 2: воркер на Cloudflare]
    W[Воркер simplegram: проверка ввода, частота]
    C[Разговор: Durable Object, по одному на разговор]
    S[(Хранилище разговора: до 100 пар, сводка, ключи идемпотентности; 7 дней)]
    L[(Журналы Workers: без текста, ответа, сводки, IP и id разговора)]
    RL[(Rate Limiting: IP около минуты)]
    W --> L
    W --> RL
    W -- "id разговора, текст, Idempotency-Key" --> C
    C <--> S
    C --> L
  end
  subgraph B3[Граница 3: Workers AI]
    AI[Llama 4 Scout]
  end
  P -- "HTTPS: текст, id разговора" --> W
  C -- "системный промпт + сводка + пары + вопрос; промпт фолда или компактинга + пары" --> AI
  AI -- "JSON reply или summary: недоверенные данные" --> C
  W -- "HTTPS: ответ, история или ошибка RFC 9457" --> P
```

Изменения этапа 3: тексты пар и сводка хранятся в `S` до 7 дней (PRV-002); идентификатор разговора — единственный ключ доступа к `S` (PRV-003, TM-012); сводка — данные, составленные моделью из сообщений посетителя, и снова попадает в промпт (TM-009). Каждый разговор — отдельный Durable Object, общего изменяемого состояния между разговорами нет (TM-015).
