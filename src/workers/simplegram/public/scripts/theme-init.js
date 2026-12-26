// Классический (не модульный) скрипт в <head>: выставляет тему (AC-09) и буквы интерфейса (AC-191) до
// первой отрисовки.
// Сохранённая тема важнее системной; неизвестное значение и запрет хранилища игнорируются (AC-12, AC-13).
(() => {
  const THEMES = ['light', 'dark'];
  let saved = null;
  let lettering = null;
  try {
    saved = window.localStorage.getItem('simplegram.theme');
    lettering = window.localStorage.getItem('simplegram.lettering');
  } catch (error) {
    console.warn('Theme preference is unavailable, using system theme.', error.name);
  }
  const systemTheme = window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  document.documentElement.dataset.theme = THEMES.includes(saved) ? saved : systemTheme;
  document.documentElement.dataset.lettering = lettering === 'aurebesh' ? 'aurebesh' : 'english';
})();
