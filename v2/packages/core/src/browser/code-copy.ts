import { interfaceLanguage } from '../configuration/language.js';
const blocks = document.querySelectorAll<HTMLElement>('main pre > code:not(.language-mermaid)');

blocks.forEach((code, index) => {
  const pre = code.parentElement;
  if (!pre) return;
  const button = document.createElement('button');
  button.type = 'button';
  button.lang = interfaceLanguage;
  button.className = 'code-copy';
  button.textContent = 'Copy code';
  button.setAttribute('aria-label', `Copy code block ${index + 1}`);
  const status = document.createElement('span');
  status.className = 'code-copy-status';
  status.lang = interfaceLanguage;
  status.setAttribute('role', 'status');
  pre.before(button, status);
  let copying = false;
  button.addEventListener('click', async () => {
    if (copying) return;
    copying = true;
    status.textContent = '';
    try {
      if (!navigator.clipboard?.writeText) throw new Error('clipboard unavailable');
      await navigator.clipboard.writeText(code.textContent ?? '');
      status.textContent = 'Code copied.';
    } catch {
      status.textContent = 'Copy unavailable. Select the code to copy.';
    } finally {
      copying = false;
    }
  });
});
