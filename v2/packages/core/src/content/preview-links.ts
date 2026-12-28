import { interfaceLanguage } from '../configuration/language.js';
import { parseFragment, serialize, type DefaultTreeAdapterTypes } from 'parse5';
import type { InspectedReference } from './reference-inventory.js';

/** Read the actual IDs emitted for a diagnostic page. */
export function previewAnchors(html: string): Set<string> {
  const ids = new Set<string>();
  const visit = (node: DefaultTreeAdapterTypes.Node): void => {
    if ('attrs' in node) {
      const id = node.attrs.find((attribute) => attribute.name === 'id')?.value;
      if (id) ids.add(id);
    }
    if ('childNodes' in node) node.childNodes.forEach(visit);
  };
  visit(parseFragment(html));
  return ids;
}

/** Separate generated fallback wording from the authored label or image alternative. */
function fallbackTitle(node: DefaultTreeAdapterTypes.Element, language: string): void {
  const title = 'Not included in this diagnostic preview';
  if (language === interfaceLanguage) { node.attrs.push({ name: 'title', value: title }); return; }
  const parent = node.parentNode;
  if (!parent || !parent.childNodes.includes(node)) throw new Error('diagnostic fallback has no owned parent');
  const wrapper = parseFragment('<span></span>').childNodes[0] as DefaultTreeAdapterTypes.Element;
  wrapper.attrs = [{ name: 'lang', value: interfaceLanguage }, { name: 'title', value: title }];
  wrapper.parentNode = parent;
  parent.childNodes[parent.childNodes.indexOf(node)] = wrapper;
  wrapper.childNodes = [node];
  node.parentNode = wrapper;
  if (!node.attrs.some((item) => item.name === 'lang')) node.attrs.push({ name: 'lang', value: language });
}

/** Restrict local preview links to the pages and passive assets in this snapshot. */
export function rewritePreviewLinks(html: string, references: InspectedReference[], pages: Map<string, string>, assets: Map<string, string>, anchors: Map<string, Set<string>>, contentLanguage = interfaceLanguage): string {
  const lookup = new Map<string, InspectedReference | null>();
  for (const reference of references) {
    const key = `${reference.kind}\0${reference.destination}`;
    const previous = lookup.get(key);
    if (previous === undefined) lookup.set(key, reference);
    else if (previous === null || previous.status !== reference.status || previous.target !== reference.target) lookup.set(key, null);
  }
  const fragment = parseFragment(html);
  const ids = previewAnchors(html);
  const visit = (node: DefaultTreeAdapterTypes.Node, inheritedLanguage: string): void => {
    const language = 'attrs' in node ? node.attrs.find((item) => item.name === 'lang')?.value ?? inheritedLanguage : inheritedLanguage;
    if ('tagName' in node && 'attrs' in node) {
      const kind = node.tagName === 'a' ? 'link' : node.tagName === 'img' ? 'image' : null;
      const name = kind === 'link' ? 'href' : 'src';
      if (kind !== null) {
        const attribute = node.attrs.find((item) => item.name === name);
        if (attribute) {
          const reference = lookup.get(`${kind}\0${attribute.value}`);
          let localAnchor = false;
          if (kind === 'link' && attribute.value.startsWith('#')) {
            try { localAnchor = ids.has(decodeURIComponent(attribute.value.slice(1))); } catch { /* Leave malformed anchors disabled. */ }
          }
          if (localAnchor || (kind === 'link' && reference?.status === 'external')) {
            // Existing local anchors and explicit external links need no route rewriting.
          } else {
            let target = !(kind === 'link' && attribute.value.startsWith('#')) && reference?.status === 'present' && reference.target !== null
              ? (kind === 'link' ? pages.get(reference.target) : assets.get(reference.target)) : undefined;
            const hash = kind === 'link' ? attribute.value.indexOf('#') : -1;
            if (target && hash >= 0 && hash < attribute.value.length - 1 && reference?.target) {
              try { if (!anchors.get(reference.target)?.has(decodeURIComponent(attribute.value.slice(hash + 1)))) target = undefined; }
              catch { target = undefined; }
            }
            if (target) {
              attribute.value = `${target}${hash < 0 ? '' : attribute.value.slice(hash)}`;
            } else {
              node.attrs = node.attrs.filter((item) => item !== attribute);
              if (!node.attrs.some((item) => item.name === 'title')) fallbackTitle(node, language);
            }
          }
        }
      }
    }
    if ('childNodes' in node) node.childNodes.forEach((child) => visit(child, language));
  };
  visit(fragment, contentLanguage);
  return serialize(fragment);
}
