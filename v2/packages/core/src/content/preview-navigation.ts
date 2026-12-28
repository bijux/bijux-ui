import { interfaceLanguage } from '../configuration/language.js';
import { nativeNavigationIntent, type NavigationItem } from '../configuration/legacy-navigation.js';

const escape = (text: string): string => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');

/** Present observed navigation while linking only to included, verified preview targets. */
export function previewNavigation(items: NavigationItem[], routes: Map<string, string>, anchors: Map<string, Set<string>>, current?: string, language = interfaceLanguage): string {
  if (!items.length) return '';
  try { nativeNavigationIntent(items); }
  catch { return `<nav lang="${interfaceLanguage}" aria-label="Observed documentation navigation"><p>Observed navigation cannot be represented safely in this preview.</p></nav>`; }
  const list = (entries: NavigationItem[]): string => `<ul${language === interfaceLanguage ? '' : ` lang="${escape(language)}"`}>${entries.map((item) => {
    if (item.kind === 'section') return `<li><span>${escape(item.label)}</span>${list(item.children)}</li>`;
    const label = escape(item.label ?? item.destination);
    const hash = item.destination.indexOf('#');
    const source = hash < 0 ? item.destination : item.destination.slice(0, hash);
    const fragment = hash < 0 ? '' : item.destination.slice(hash + 1);
    let route = routes.get(source);
    if (route && fragment) {
      try { if (!anchors.get(source)?.has(decodeURIComponent(fragment))) route = undefined; }
      catch { route = undefined; }
    }
    if (!route) {
      const content = language === interfaceLanguage ? label : `<span lang="${escape(language)}">${label}</span>`;
      return `<li><span${language === interfaceLanguage ? '' : ` lang="${interfaceLanguage}"`} aria-disabled="true" title="Not included in this diagnostic preview">${content}</span></li>`;
    }
    const href = `${route}${hash < 0 ? '' : `#${fragment}`}`;
    const active = source === current && !fragment ? ' aria-current="page"' : '';
    return `<li><a href="${escape(href)}"${active}>${label}</a></li>`;
  }).join('')}</ul>`;
  return `<nav${language === interfaceLanguage ? '' : ` lang="${interfaceLanguage}"`} aria-label="Observed documentation navigation"><details><summary>Documentation navigation</summary>${list(items)}</details></nav>`;
}
