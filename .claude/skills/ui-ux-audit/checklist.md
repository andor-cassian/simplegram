# Чек-лист UI, UX, accessibility

## Эвристики Nielsen

| ID | Эвристика | Проверка |
| --- | --- | --- |
| H-01 | Visibility of system status | Видно состояние операции |
| H-02 | Match between system and the real world | Термины пользователя |
| H-03 | User control and freedom | Отмена и выход из любого состояния |
| H-04 | Consistency and standards | Одинаковые элементы ведут себя одинаково |
| H-05 | Error prevention | Ограничения ввода, подтверждение |
| H-06 | Recognition rather than recall | Варианты видны, не нужно запоминать |
| H-07 | Flexibility and efficiency of use | Быстрые пути, клавиатурные команды |
| H-08 | Aesthetic and minimalist design | Одно основное действие, нет лишнего |
| H-09 | Help users recognize, diagnose, and recover from errors | Что произошло и что сделать |
| H-10 | Help and documentation | Подсказки в контексте |

Оценка Nielsen: 4 препятствует задаче, 3 существенно затрудняет, 2 незначительно затрудняет, 1 косметический дефект, 0 не проблема.

## WCAG 2.2 AA

| Критерий | Проверка |
| --- | --- |
| 1.1.1 Non-text Content | Текстовые альтернативы |
| 1.3.1 Info and Relationships | Семантическая разметка |
| 1.4.3 Contrast (Minimum) | T-CONTRAST |
| 1.4.10 Reflow | Нет горизонтальной прокрутки на 320 CSS-пикселях |
| 1.4.11 Non-text Contrast | T-CONTRAST-UI |
| 2.1.1 Keyboard | Все функции с клавиатуры |
| 2.4.3 Focus Order | Логичный порядок фокуса |
| 2.4.7 Focus Visible | Фокус виден |
| 2.4.11 Focus Not Obscured (Minimum) | Фокус не перекрыт |
| 2.5.7 Dragging Movements | Альтернатива перетаскиванию |
| 2.5.8 Target Size (Minimum) | T-TARGET |
| 3.3.1 Error Identification | Ошибка обозначена текстом |
| 3.3.7 Redundant Entry | Нет повторного ввода |
| 3.3.8 Accessible Authentication (Minimum) | Вход без когнитивного теста, вставка разрешена |
| 4.1.2 Name, Role, Value | Доступно программам экранного доступа |

## Состояния и design system

| ID | Проверка |
| --- | --- |
| UIA-01 | Шесть состояний экрана (UI-06) |
| UIA-02 | Состояния интерфейса LLM (UI-07) |
| UIA-03 | Нет значений вне design tokens (UI-01) |
| UIA-04 | Нет дублирующих компонентов (UI-02) |
| UIA-05 | Тексты только в словарях локализации (UI-05) |

## Юзабилити-тест
Участники по порогу T-USERS, сценарии из спецификации. Метрики: task success rate, время задачи, доля ошибок, SUS по порогу T-SUS.
