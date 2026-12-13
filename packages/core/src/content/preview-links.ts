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

/** Restrict local preview links to the pages and passive assets in this snapshot. */
export function rewritePreviewLinks(html: string, references: InspectedReference[], pages: Map<string, string>, assets: Map<string, string>, anchors: Map<string, Set<string>>): string {
  const lookup = new Map<string, InspectedReference | null>();
  for (const reference of references) {
    const key = `${reference.kind}\0${reference.destination}`;
    const previous = lookup.get(key);
    if (previous === undefined) lookup.set(key, reference);
    else if (previous === null || previous.status !== reference.status || previous.target !== reference.target) lookup.set(key, null);
  }
  const fragment = parseFragment(html);
  const ids = previewAnchors(html);
  const visit = (node: DefaultTreeAdapterTypes.Node): void => {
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
              if (!node.attrs.some((item) => item.name === 'title')) node.attrs.push({ name: 'title', value: 'Not included in this diagnostic preview' });
            }
          }
        }
      }
    }
    if ('childNodes' in node) node.childNodes.forEach(visit);
  };
  visit(fragment);
  return serialize(fragment);
}
