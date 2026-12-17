// Блок «Token accuracy» (FR-80, AC-91…AC-93): только чтение, загружается отдельно от формы
// настроек, поэтому его сбой не мешает сохранять параметры. Состояния: загрузка, нет данных,
// ошибка с Retry, данные.

import { loadTokenAccuracy } from './admin-api.js';
import { renderFacts } from './admin-view.js';

const RATIO_DIGITS = 3;
const ratio = (value) => value.toFixed(RATIO_DIGITS);

function accuracyFacts(accuracy, texts) {
  const labels = texts.accuracy;
  return [
    [labels.samples, texts.samples(accuracy.samples)],
    [labels.tokenizerRatio, ratio(accuracy.tokenizerRatio)],
    [labels.range, texts.ratioRange(ratio(accuracy.minRatio), ratio(accuracy.maxRatio))],
    [
      labels.withinThreshold,
      texts.withinThreshold(
        accuracy.withinThreshold,
        accuracy.samples,
        accuracy.driftWarningPercent,
      ),
    ],
    [labels.roughRatio, ratio(accuracy.roughRatio)],
    [labels.updatedAt, new Date(accuracy.updatedAt).toLocaleString()],
  ];
}

export function setupTokenAccuracy(root, texts) {
  const part = (suffix) => root.querySelector(`#token-accuracy-${suffix}`);
  const loading = part('loading');
  const empty = part('empty');
  const error = part('error');
  const list = part('list');

  function show(visible) {
    [loading, empty, error, list].forEach((element) => {
      element.hidden = element !== visible;
    });
  }

  async function load() {
    show(loading);
    const result = await loadTokenAccuracy();
    if (!result.ok) return show(error);
    if (result.accuracy.samples === 0) return show(empty);
    try {
      renderFacts(list, accuracyFacts(result.accuracy, texts));
    } catch (failure) {
      // Ответ не по контракту (нет чисел): ошибка с Retry вместо вечной загрузки.
      console.warn('Unexpected token accuracy response.', failure.name);
      return show(error);
    }
    show(list);
  }

  part('retry').addEventListener('click', load);
  return load;
}
