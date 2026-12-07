# CVSS v4.0

Сокращения AC, PR, UI здесь обозначают метрики CVSS.

## Группы метрик

| Группа | Оценивает | Содержание |
| --- | --- | --- |
| Base | Нашедший уязвимость | Свойства уязвимости |
| Threat | Владелец безопасности | Exploit Maturity: Attacked, POC, Unreported |
| Environmental | Владелец системы | Требования CR, IR, AR и изменённые метрики Base |
| Supplemental | Владелец системы | Дополнительные сведения, на оценку не влияют |

## Метрики Base
- Attack Vector (AV): Network, Adjacent, Local, Physical.
- Attack Complexity (AC): Low, High.
- Attack Requirements (AT): None, Present.
- Privileges Required (PR): None, Low, High.
- User Interaction (UI): None, Passive, Active.
- Уязвимая система (VC, VI, VA): High, Low, None.
- Последующие системы (SC, SI, SA): High, Low, None.

Для AI-компонентов уязвимая система это компонент с LLM, последующие системы доступны через инструменты агента.

## Обозначение
CVSS-B, CVSS-BT, CVSS-BE, CVSS-BTE. Для критичности используется CVSS-BTE.

## Шкала
- 9.0–10.0 Critical.
- 7.0–8.9 High.
- 4.0–6.9 Medium.
- 0.1–3.9 Low.

## Порядок
1. Описать компонент, условие эксплуатации, воздействие.
2. Определить Base.
3. Определить Exploit Maturity по CISA KEV, публичным эксплойтам, EPSS.
4. Определить CR, IR, AR по классификации данных.
5. Рассчитать в калькуляторе FIRST: https://www.first.org/cvss/calculator/4.0
6. Записать вектор в находку, например `CVSS:4.0/AV:N/AC:L/AT:N/PR:L/UI:N/VC:H/VI:N/VA:N/SC:N/SI:N/SA:N/E:P/CR:H`.

## Правила
- Уязвимость зависимости: Base от поставщика или NVD, Threat и Environmental пересчитываются.
- Уязвимость из CISA KEV повышает критичность на один уровень.
- Недостижимый код подтверждается анализом достижимости и принимается как риск через ADR.
