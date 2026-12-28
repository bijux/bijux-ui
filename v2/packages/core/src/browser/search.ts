import { documentLanguage, interfaceLanguage } from '../configuration/language.js';
type Entry = { language?: string; title: string; href: string; text: string };

const input = document.querySelector<HTMLInputElement>('#site-search-query');
const form = document.querySelector<HTMLFormElement>('#site-search-form');
const results = document.querySelector<HTMLOListElement>('#site-search-results');
const status = document.querySelector<HTMLElement>('#site-search-status');
const more = document.querySelector<HTMLButtonElement>('#site-search-more');

if (input && form && results && status && more) {
  const query = input;
  const list = results;
  const message = status;
  const next = more;
  form.addEventListener('submit', (event) => event.preventDefault());
  try {
    const response = await fetch(new URL('search-index.json', import.meta.url));
    if (!response.ok) throw new Error('search index unavailable');
    const data: unknown = await response.json();
    if (!Array.isArray(data) || data.length > 10_000 || !data.every((item: unknown) =>
      typeof item === 'object' && item !== null && 'title' in item && typeof item.title === 'string'
      && 'text' in item && typeof item.text === 'string' && 'href' in item && typeof item.href === 'string'
      && (!('language' in item) || documentLanguage(item.language, 'search entry language') === item.language)
      && /^(?:\.\/|(?:[A-Za-z0-9_-]+\/)+)(?:#(?:[A-Za-z0-9._~-]|%[0-9a-fA-F]{2})+)?$/.test(item.href))) throw new Error('invalid search index');
    // Prepare matching text once; display spelling and source-tree order remain unchanged.
    const entries = (data as Entry[]).map(({ title, href, text, language }) => ({
      title, href, language, content: `${title} ${text}`.normalize('NFC').toLowerCase(),
    }));
    let matches: typeof entries = [];
    let shown = 0;
    const append = (): void => {
      for (const entry of matches.slice(shown, shown + 20)) {
        const item = document.createElement('li');
        item.lang = entry.language ?? interfaceLanguage;
        const link = document.createElement('a');
        link.href = new URL(entry.href, import.meta.url).href;
        link.textContent = entry.title;
        item.append(link);
        list.append(item);
      }
      shown = Math.min(shown + 20, matches.length);
      next.hidden = shown === matches.length;
      const count = `${matches.length} ${matches.length === 1 ? 'result' : 'results'}`;
      message.textContent = next.hidden ? `${count}.` : `${count}; showing ${shown}.`;
    };
    next.addEventListener('click', () => {
      const previous = shown;
      append();
      // Keep the next unread result reachable even when the final batch hides its button.
      list.children.item(previous)?.querySelector('a')?.focus();
    });
    const render = (): void => {
      list.replaceChildren();
      next.hidden = true;
      matches = [];
      shown = 0;
      const terms = query.value.trim().slice(0, 100).normalize('NFC').toLowerCase().split(/\s+/).filter(Boolean);
      if (!terms.length) { message.textContent = 'Enter words to search the site.'; return; }
      if (terms.length > 10) { message.textContent = 'Use at most 10 search terms.'; return; }
      matches = entries.filter((entry) => terms.every((term) => entry.content.includes(term)));
      append();
    };
    query.addEventListener('input', render);
    render();
  } catch {
    message.textContent = 'Search is unavailable. Use the all-pages index instead.';
  }
}
