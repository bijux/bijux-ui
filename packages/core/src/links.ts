import { parse, type DefaultTreeAdapterTypes } from 'parse5';

/** Validate same-page anchors; external destinations are not fetched. */
export function checkPageLinks(html: string): void {
  const ids = new Set<string>();
  const links: string[] = [];
  const visit = (node: DefaultTreeAdapterTypes.Node): void => {
    if ('attrs' in node) {
      const id = node.attrs.find((attribute) => attribute.name === 'id')?.value;
      if (id !== undefined) {
        if (ids.has(id)) throw new Error(`duplicate id: ${id}`);
        ids.add(id);
      }
      if (node.tagName === 'a') {
        const href = node.attrs.find((attribute) => attribute.name === 'href')?.value;
        if (href !== undefined) links.push(href);
      }
      if (node.tagName === 'img') {
        const src = node.attrs.find((attribute) => attribute.name === 'src')?.value;
        if (src !== undefined && !/^https?:/i.test(src)) throw new Error(`unsupported image destination: ${src}`);
      }
    }
    if ('childNodes' in node) node.childNodes.forEach(visit);
  };
  visit(parse(html));
  for (const href of links) {
    if (/^(https?:|mailto:)/i.test(href)) continue;
    if (href === '' || href === 'index.html') continue;
    const fragment = href.startsWith('#') ? href.slice(1) : href.startsWith('index.html#') ? href.slice(11) : undefined;
    if (fragment === undefined) throw new Error(`unsupported link: ${href}`);
    let id: string;
    try { id = decodeURIComponent(fragment); } catch { throw new Error(`invalid link encoding: ${href}`); }
    if (id && !ids.has(id)) throw new Error(`missing anchor: ${href}`);
  }
}
