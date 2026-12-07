---
name: code-quality-sqale
description: Оценка качества кода и технического долга по SQALE. Использовать для нового кода в pull request, перед выпуском и ежеквартально.
---

# SQALE

## Порядок
1. Получить нарушения и remediation cost из SonarQube.
2. Распределить нарушения по характеристикам.
3. Рассчитать индекс SQALE, technical debt ratio, рейтинг всего и нового кода.
4. Выделить десять файлов с наибольшим долгом.
5. Составить план устранения снизу пирамиды вверх.
6. Записать находки в `docs/REGISTERS.md`: Blocker как Critical, Critical как High, Major как Medium, Minor и Info как Low.

Пороги: T-SQALE-NEW, T-SQALE-ALL.

## Характеристики снизу вверх

| Характеристика | Требования |
| --- | --- |
| 1. Testability | T-CC, T-PARAMS, нет скрытых зависимостей |
| 2. Reliability | Обработка ошибок, нет пустых `catch`, освобождение ресурсов |
| 3. Changeability | T-DUP, соблюдение слоёв |
| 4. Efficiency | Нет запросов в цикле, утечек памяти |
| 5. Security | Нет уязвимостей и security hotspots |
| 6. Maintainability | Имена, T-FN, T-FILE |
| 7. Portability | Конфигурация вне кода |
| 8. Reusability | Общие компоненты вместо копий |

## Расчёт
- Индекс SQALE: сумма remediation cost.
- Technical debt ratio: индекс, делённый на стоимость разработки кода.

## Рейтинг

| Рейтинг | Technical debt ratio |
| --- | --- |
| A | до 5 % |
| B | 6–10 % |
| C | 11–20 % |
| D | 21–50 % |
| E | более 50 % |
