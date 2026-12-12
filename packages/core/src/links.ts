import { posix } from 'node:path';
import { parse, serialize, type DefaultTreeAdapterTypes } from 'parse5';

export interface LinkPage {
  source: string;
  output: string;
  html: string;
}

type Element = DefaultTreeAdapterTypes.Element;

/** Resolve and validate local links against the complete generated page inventory. */
export function resolveSiteLinks(pages: LinkPage[], imagePaths: string[], basePath: string): LinkPage[] {
  const images = new Set(imagePaths);
  const documents = new Map<string, { page: LinkPage; tree: DefaultTreeAdapterTypes.Document; ids: Set<string>; links: Element[]; images: Element[] }>();
  for (const page of pages) {
    const tree = parse(page.html);
    const ids = new Set<string>();
    const links: Element[] = [];
    const imageElements: Element[] = [];
    const visit = (node: DefaultTreeAdapterTypes.Node): void => {
      if ('attrs' in node) {
        const id = node.attrs.find((attribute) => attribute.name === 'id')?.value;
        if (id !== undefined) {
          if (ids.has(id)) throw new Error(`duplicate id in ${page.source}: ${id}`);
          ids.add(id);
        }
        if (node.tagName === 'a') links.push(node);
        if (node.tagName === 'img') imageElements.push(node);
      }
      if ('childNodes' in node) node.childNodes.forEach(visit);
    };
    visit(tree);
    documents.set(page.source, { page, tree, ids, links, images: imageElements });
  }
  for (const current of documents.values()) {
    const localPath = (path: string): string => {
      const origin = path.startsWith('/') ? '' : posix.dirname(current.page.source);
      const relativePath = path.startsWith(basePath) ? path.slice(basePath.length) : path.replace(/^\/+/, '');
      const result = posix.normalize(posix.join(origin, relativePath));
      if (result === '..' || result.startsWith('../')) throw new Error(`link leaves source: ${path}`);
      return result;
    };
    for (const image of current.images) {
      const attribute = image.attrs.find((item) => item.name === 'src');
      if (!attribute) throw new Error('image source is missing');
      if (/^https?:/i.test(attribute.value)) continue;
      if (/[?#]/.test(attribute.value) || attribute.value.startsWith('//')) throw new Error(`unsupported image destination: ${attribute.value}`);
      let decoded: string;
      try { decoded = decodeURIComponent(attribute.value); } catch { throw new Error(`invalid image encoding: ${attribute.value}`); }
      const source = localPath(decoded);
      if (!images.has(source)) throw new Error(`missing or unsupported local image: ${attribute.value}`);
      attribute.value = posix.relative(posix.dirname(current.page.output), source);
    }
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
        let sourcePath = localPath(decodedPath);
        if (images.has(sourcePath)) {
          if (separator >= 0) throw new Error(`image link fragments are unsupported: ${href}`);
          attribute.value = posix.relative(posix.dirname(current.page.output), sourcePath);
          continue;
        }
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
