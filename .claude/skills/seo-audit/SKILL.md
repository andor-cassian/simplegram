---
name: seo-audit
description: Технический аудит SEO и производительности публичных страниц. Использовать перед выпуском изменений публичных страниц и ежемесячно.
---

# Аудит SEO

Вход: URL окружения, `sitemap.xml`, Google Search Console, RUM.

1. Просканировать сайт: Screaming Frog или аналог.
2. Проверить исходный HTML ключевых страниц без JavaScript.
3. Пройти чек-лист.
4. Записать находки в `docs/REGISTERS.md`.

## Чек-лист

| ID | Проверка | Критичность |
| --- | --- | --- |
| SEOA-01 | Ключевые страницы в индексе, нет случайного `noindex` | Critical |
| SEOA-02 | `robots.txt` не блокирует нужное, `preview` и `staging` закрыты | Critical |
| SEOA-03 | Нет ответов 4xx, 5xx и цепочек перенаправлений | High |
| SEOA-04 | Основное содержимое без JavaScript | High |
| SEOA-05 | Core Web Vitals по T-LCP, T-INP, T-CLS (Search Console, CrUX) | High |
| SEOA-06 | Мобильная вёрстка, HTTPS без смешанного содержимого | High |
| SEOA-07 | `sitemap.xml` только с каноническими URL и кодом 200 | Medium |
| SEOA-08 | `canonical` корректен, нет дублей | Medium |
| SEOA-09 | Уникальные `title` по T-TITLE и `description` | Medium |
| SEOA-10 | Один `h1`, иерархия заголовков | Medium |
| SEOA-11 | `hreflang` взаимный, есть `x-default` | Medium |
| SEOA-12 | JSON-LD валиден в Rich Results Test | Medium |
| SEOA-13 | Нет битых ссылок и страниц без входящих ссылок | Medium |
| SEOA-14 | Нет дублирующегося и малосодержательного содержимого | Medium |
| SEOA-15 | Изображения с `alt`, в AVIF или WebP | Low |
| SEOA-16 | Прямой ответ в начале раздела, автор, дата обновления | Low |
| SEOA-17 | Политика AI-краулеров в `robots.txt` зафиксирована в ADR | Low |
