const media = window.matchMedia('(prefers-color-scheme: light)');
const choices = new Set(['auto', 'light', 'dark']);
const selects = (): NodeListOf<HTMLSelectElement> => document.querySelectorAll<HTMLSelectElement>('[data-bijux-theme-key]');
const storageKey = selects()[0]?.dataset.bijuxThemeKey;
let choice = 'auto';
if (storageKey) {
  try {
    const stored = localStorage.getItem(storageKey);
    if (stored && choices.has(stored)) choice = stored;
  } catch { /* Keep the current choice when storage is unavailable. */ }
}
function apply(): void {
  document.documentElement.dataset.theme = choice === 'auto' ? (media.matches ? 'light' : 'dark') : choice;
  for (const select of selects()) select.value = choice;
}
document.addEventListener('change', (event) => {
  const target = event.target;
  if (!(target instanceof HTMLSelectElement) || !target.matches('[data-bijux-theme-key]') || !choices.has(target.value)) return;
  choice = target.value;
  if (storageKey) {
    try { localStorage.setItem(storageKey, choice); } catch { /* Keep the current choice when storage is unavailable. */ }
  }
  apply();
});
media.addEventListener('change', () => { if (choice === 'auto') apply(); });
apply();
