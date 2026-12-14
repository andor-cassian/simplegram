# Архитектура simplegram

Состояние: этап 4 (админка: параметры памяти, лимиты, параметры модели и промпты в Durable Object `Settings`, меняются без выпуска; ADR-0006). Этап 3 — память чата (ADR-0005). Решения: `docs/adr/`. Спецификации: `docs/specs/web-chat.md`, `docs/specs/admin.md`. Модель, промпт и лимиты: `docs/AI.md`.

## C4. Уровень 1: контекст

Кто пользуется системой и с какими внешними системами она связана.

```mermaid
C4Context
  title simplegram: контекст системы
  Person(visitor, "Посетитель", "Открывает чат по ссылке, пишет сообщения")
  Person(engineer, "Инженер", "Утверждает изменения, выпускает новые версии, меняет настройки в админке")
  System(simplegram, "simplegram", "Публичный веб-чат на Cloudflare Workers")
  System_Ext(workersai, "Workers AI", "Модель Llama 4 Scout, 10 000 нейронов в сутки на бесплатном тарифе")
  System_Ext(github, "GitHub", "Репозиторий, pull request, GitHub Actions")
  System_Ext(cloudflare, "Cloudflare", "Выполнение воркера, адрес workers.dev, Rate Limiting")

  Rel(visitor, simplegram, "Отправляет сообщения, получает ответ ИИ, продолжает или удаляет разговор", "HTTPS")
  Rel(engineer, simplegram, "Меняет параметры и промпты на /admin, без входа до ДЗ 3, раздел 3", "HTTPS")
  Rel(simplegram, workersai, "Промпт со сводкой и окном пар → ответ JSON; пары → сводка JSON", "привязка AI")
  Rel(engineer, github, "Мержит pull request")
  Rel(github, cloudflare, "Выпускает новую версию воркера", "Wrangler, API-токен")
  Rel(cloudflare, simplegram, "Выполняет, хранит разговоры и настройки в Durable Objects")
```

## C4. Уровень 2: контейнеры

Из каких частей состоит система.

```mermaid
C4Container
  title simplegram: контейнеры
  Person(visitor, "Посетитель")
  Person(engineer, "Инженер")
  System_Ext(workersai, "Workers AI", "@cf/meta/llama-4-scout-17b-16e-instruct")
  System_Boundary(sg, "simplegram") {
    Container(page, "Страница чата", "HTML, CSS, JavaScript", "Лента, метка AI, индикатор ожидания, переключатель темы, New chat. Восстанавливает разговор после обновления, отправляет сообщения по очереди")
    Container(admin, "Страница админки", "HTML, CSS, JavaScript", "Форма параметров и трёх промптов, сброс к умолчаниям, оценка стоимости, журнал изменений. Ссылки из чата нет, noindex")
    Container(worker, "Воркер simplegram", "Cloudflare Worker, Hono, Zod", "Отдаёт статические файлы, проверяет ввод и частоту, читает действующие настройки и передаёт сообщение в разговор вместе с ними и функцией вызова модели")
    Container(settings, "Настройки", "Durable Object Settings, SQLite", "Один объект на чат: версия, значения, три промпта, журнал 20 изменений; сохранение одной транзакцией с проверкой версии")
    Container(conversation, "Разговор", "Durable Object Conversation, SQLite", "Один объект на разговор: очередь запросов, фолд и компактинг, сводка, окно (по умолчанию до 4 000 токенов), история до 100 пар, удаление через срок хранения из настроек (1–7 дней)")
    ContainerDb(limiter, "Счётчики частоты", "Workers Rate Limiting", "Сообщения и сохранения настроек отдельно: по 10 за 60 с на IP-адрес, живут около минуты")
    ContainerDb(browserStore, "Настройки страницы", "localStorage браузера", "Тема и идентификатор разговора, без сообщений")
  }

  Rel(visitor, page, "Пишет и читает сообщения")
  Rel(page, worker, "Загружает страницу и публичные настройки; отправляет сообщение; загружает и удаляет разговор", "HTTPS, JSON")
  Rel(engineer, admin, "Меняет параметры и промпты")
  Rel(admin, worker, "Читает и сохраняет настройки", "HTTPS, JSON")
  Rel(worker, settings, "Действующие настройки на каждое сообщение; чтение и сохранение для админки", "RPC")
  Rel(worker, limiter, "Проверяет частоту по IP до вызова модели и до сохранения настроек")
  Rel(worker, conversation, "Сообщение, история, удаление", "RPC")
  Rel(conversation, workersai, "Фолд или компактинг (15 с), затем ответ (20 с) через функцию воркера", "привязка AI")
  Rel(page, browserStore, "Читает и сохраняет тему и id разговора")
```

## Устройство воркера

```text
src/workers/simplegram/
  wrangler.toml          имя simplegram, assets, привязки AI, MESSAGE_RATE_LIMITER, SETTINGS_RATE_LIMITER, CONVERSATIONS и SETTINGS (Durable Objects), промпты как текст
  index.js               Hono: маршруты и middleware (журнал, X-Request-Id, частота, ошибки); экспорт классов Conversation и Settings
  README.md
  public/                интерфейс: index.html (чат), admin.html (админка), styles/, scripts/, scripts/admin/, i18n/
  features/web-chat/
    api/                 обработчики сообщения, истории и удаления: проверка ввода, коды ошибок, журнал вызовов модели
    application/         сценарий «ответить в разговоре»: фолд или компактинг, ответ, проверка схемой, повтор
    adapters/            Workers AI (модель, параметры, тайм-ауты); Durable Object Conversation и доступ к нему
    domain/              проверка текста по длине из настроек; параметры памяти по умолчанию; выбор шага памяти и сборка промпта
  features/settings/
    api/                 обработчики админки и публичных настроек; событие settings.updated
    adapters/            Durable Object Settings, чтение настроек чатом с запасными значениями, значения по умолчанию
    domain/              границы и согласование значений, журнал изменений
src/platform/            журнал JSON, ошибки RFC 9457, X-Request-Id, ограничение частоты, чтение тела JSON
src/prompts/web-chat/    system.md — системный промпт; summarize.md — фолд; compact.md — компактинг (значения по умолчанию, ADR-0006)
src/contracts/http/      simplegram.openapi.yaml
src/contracts/llm/       chat-reply.schema.json, conversation-summary.schema.json — structured output модели
```

Запрос `POST /api/v1/messages` проходит:

1. `requestContext` — `X-Request-Id`, журнал запроса.
2. `rateLimit` — 10 запросов за 60 с с одного IP, иначе 429 RATE_LIMITED (ADR-0002).
3. Обработчик — размер и тип тела, Zod-схема из контракта, формат `Idempotency-Key`. Без `conversationId` создаётся новый разговор, с ним открывается существующий.
4. Обработчик читает действующие настройки у объекта `Settings` (при сбое — значения по умолчанию и событие `settings.fallback`, FR-41).
5. Durable Object разговора по RPC получает сообщение, параметры и промпты из настроек и функцию «спросить модель». Запросы одного разговора идут строго по одному; повтор с тем же `Idempotency-Key` возвращает сохранённый ответ.
6. Сценарий `replyInConversation` — доменное правило (длина из настроек), при необходимости компактинг или фолд, затем ответ; каждый ответ модели проверяется схемой, один повтор. Пара, окно и сводка сохраняются одной транзакцией, будильник удаления переставляется на срок хранения из настроек.
7. Ответ `{ "reply", "conversationId" }`, либо 404 CONVERSATION_NOT_FOUND, 503 MODEL_UNAVAILABLE, 502 MODEL_BAD_OUTPUT.

`GET /api/v1/conversations/{id}/messages` и `DELETE /api/v1/conversations/{id}` проходят `requestContext` без ограничения частоты (TM-011) и обращаются к тому же объекту; история не отдаёт разговор старше срока хранения из настроек.

Админка (ADR-0006): `GET /api/v1/admin/settings` отдаёт настройки, границы, значения по умолчанию, параметры только для чтения и журнал. `PUT /api/v1/admin/settings` проходит `rateLimit` с привязкой `SETTINGS_RATE_LIMITER` (10 сохранений за 60 с), проверку тела и правила FR-30…FR-32, затем объект `Settings` в одной транзакции сверяет версию (иначе 409 SETTINGS_CONFLICT), записывает настройки и журнал. `GET /api/v1/settings` отдаёт странице чата длину сообщения и срок хранения. Входа нет до ДЗ 3, раздел 3 (TM-016).

## DFD с границами доверия

### DFD этапа 2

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

Персональные данные на этапе 2: текст сообщения в потоках P → W → AI и IP-адрес в потоке W → RL. Текст и ответ не сохранялись и не журналируются (NFR-04), IP-адрес не журналируется (PRV-001). Ответ модели считается недоверенным: проверяется схемой и выводится только как текст (AI-12, TM-008).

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

### DFD этапа 5: токены

```mermaid
flowchart LR
  subgraph B0[Репозиторий Meta на GitHub]
    MV[(tokenizer.model, SHA-256 закреплён)]
  end
  subgraph B2[Граница 2: воркер на Cloudflare]
    W[Воркер simplegram]
    T[Токенизатор Llama 4: BPE, словарь в памяти экземпляра]
    C[Разговор: Durable Object]
    S[(Пары с числом токенов, сводка с числом токенов)]
    L[(Журналы: promptTokens, inputTokens, tokenizeMs, без текста)]
    W --> T
    C --> T
    C <--> S
    W --> L
  end
  subgraph B1[Граница 1: устройство посетителя]
    P[Страница чата: лимит в символах = токены × 3]
  end
  MV -- "копия в репозитории через pull request" --> T
  P -- "вопрос до 2 000 символов" --> W
```

Изменения этапа 5: новой границы доверия нет — словарь входит в код воркера и попадает в него только через pull request (TM-025). Текст считается внутри воркера, наружу не уходит. Число токенов пары — производная от текста, хранится и удаляется вместе с парой; новых категорий персональных данных нет. Подсчёт на подобранном тексте может превысить лимит процессора (TM-024), запасная оценка может занижать плотный текст (TM-026).

### DFD этапа 4: админка

```mermaid
flowchart LR
  subgraph B0[Без границы доверия: кто угодно в интернете]
    X((Инженер или посторонний))
  end
  subgraph B1[Граница 1: устройство посетителя]
    V((Посетитель)) --> P[Страница чата]
  end
  subgraph B2[Граница 2: воркер на Cloudflare]
    W[Воркер simplegram]
    ST[Настройки: Durable Object, один на чат]
    SS[(Значения, промпты, версия, журнал 20 изменений)]
    C[Разговор: Durable Object]
    L[(Журналы Workers: settings.updated без текста промптов и IP)]
    W <--> ST
    ST <--> SS
    W -- "сообщение + действующие настройки" --> C
    W --> L
  end
  subgraph B3[Граница 3: Workers AI]
    AI[Llama 4 Scout]
  end
  X -- "HTTPS без входа: GET и PUT /api/v1/admin/settings" --> W
  P -- "GET /api/v1/settings: лимит длины и срок хранения" --> W
  C -- "промпты и параметры из настроек" --> AI
```

Изменения этапа 4: границы доверия между посторонним и инженером нет — API админки открыт до ДЗ 3, раздел 3 (TM-016, ADR-0006). Промпты из хранилища настроек попадают в каждый вызов модели (TM-017, TM-018). Новых категорий персональных данных нет: журнал изменений не хранит IP-адрес и сведения о том, кто сохранил.

Изменения этапа 3: тексты пар и сводка хранятся в `S` до 7 дней (PRV-002); идентификатор разговора — единственный ключ доступа к `S` (PRV-003, TM-012); сводка — данные, составленные моделью из сообщений посетителя, и снова попадает в промпт (TM-009). Каждый разговор — отдельный Durable Object, общего изменяемого состояния между разговорами нет (TM-015).
