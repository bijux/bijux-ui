import { posix } from 'node:path';
import { parse, serialize, type DefaultTreeAdapterTypes } from 'parse5';

export interface LinkPage {
  source: string;
  output: string;
  html: string;
}

type Element = DefaultTreeAdapterTypes.Element;

/** Resolve and validate local links against the complete generated page inventory. */
export function resolveSiteLinks(pages: LinkPage[]): LinkPage[] {
  const documents = new Map<string, { page: LinkPage; tree: DefaultTreeAdapterTypes.Document; ids: Set<string>; links: Element[] }>();
  for (const page of pages) {
    const tree = parse(page.html);
    const ids = new Set<string>();
    const links: Element[] = [];
    const visit = (node: DefaultTreeAdapterTypes.Node): void => {
      if ('attrs' in node) {
        const id = node.attrs.find((attribute) => attribute.name === 'id')?.value;
        if (id !== undefined) {
          if (ids.has(id)) throw new Error(`duplicate id in ${page.source}: ${id}`);
          ids.add(id);
        }
        if (node.tagName === 'a') links.push(node);
        if (node.tagName === 'img') {
          const src = node.attrs.find((attribute) => attribute.name === 'src')?.value;
          if (src !== undefined && !/^https?:/i.test(src)) throw new Error(`unsupported image destination: ${src}`);
        }
      }
      if ('childNodes' in node) node.childNodes.forEach(visit);
    };
    visit(tree);
    documents.set(page.source, { page, tree, ids, links });
  }
  for (const current of documents.values()) {
    for (const link of current.links) {
      const attribute = link.attrs.find((item) => item.name === 'href');
      if (!attribute) continue;
      const href = attribute.value;
      if (/^(https?:|mailto:)/i.test(href)) continue;
      if (href.includes('?') || href.startsWith('//')) throw new Error(`unsupported link: ${href}`);
      const separator = href.indexOf('#');
      const path = separator < 0 ? href : href.slice(0, separator);
      const fragment = separator < 0 ? '' : href.slice(separator + 1);
      let decodedPath: string;
      let decodedFragment: string;
      try {
        decodedPath = decodeURIComponent(path);
        decodedFragment = decodeURIComponent(fragment);
      } catch {
        throw new Error(`invalid link encoding: ${href}`);
      }
      let target = current;
      if (decodedPath) {
        const origin = decodedPath.startsWith('/') ? '' : posix.dirname(current.page.source);
        let sourcePath = posix.normalize(posix.join(origin, decodedPath.replace(/^\/+/, '')));
        if (sourcePath === '..' || sourcePath.startsWith('../')) throw new Error(`link leaves source: ${href}`);
        if (decodedPath.endsWith('/') || sourcePath === '.') sourcePath = posix.join(sourcePath, 'index.md');
        if (sourcePath.endsWith('/index.html') || sourcePath === 'index.html') sourcePath = sourcePath.slice(0, -5) + '.md';
        const found = documents.get(sourcePath);
        if (!found) throw new Error(`missing or unsupported local page: ${href}`);
        target = found;
      }
      if (decodedFragment && !target.ids.has(decodedFragment)) throw new Error(`missing anchor: ${href}`);
      if (!decodedPath && separator >= 0) continue;
      const route = posix.relative(posix.dirname(current.page.output), posix.dirname(target.page.output));
      attribute.value = `${route ? `${route}/` : './'}${separator >= 0 ? `#${fragment}` : ''}`;
    }
  }
  return [...documents.values()].map(({ page, tree }) => ({ ...page, html: serialize(tree) }));
}
