// Переключатель букв интерфейса: обычные или Aurebesh (docs/specs/aurebesh.md, US-41). Текст на
// странице остаётся английским, меняется только шрифт. Начальный выбор уже выставил theme-init.js.

const LETTERING_KEY = 'simplegram.lettering';

function saveLettering(lettering) {
  try {
    window.localStorage.setItem(LETTERING_KEY, lettering);
  } catch (error) {
    // Хранилище запрещено: выбор действует до перезагрузки (AC-192).
    console.warn('Lettering preference was not saved.', error.name);
  }
}

function updateToggle(button, texts) {
  const isAurebesh = document.documentElement.dataset.lettering === 'aurebesh';
  button.textContent = isAurebesh ? texts.letteringEnglishMark : texts.letteringAurebeshMark;
  button.setAttribute(
    'aria-label',
    isAurebesh ? texts.letteringToEnglish : texts.letteringToAurebesh,
  );
}

export function setupLetteringToggle(button, texts) {
  updateToggle(button, texts);
  button.addEventListener('click', () => {
    const { dataset } = document.documentElement;
    dataset.lettering = dataset.lettering === 'aurebesh' ? 'english' : 'aurebesh';
    saveLettering(dataset.lettering);
    updateToggle(button, texts);
  });
}
