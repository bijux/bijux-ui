import { lstat, readFile, readdir } from 'node:fs/promises';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { parse, type DefaultTreeAdapterTypes } from 'parse5';

/** Validate all generated local links and HTML fragments against the output graph. */
export async function validateSiteLinks(output: string, basePath: string): Promise<void> {
  const root = resolve(output);
  const pages: string[] = [];
  async function collect(prefix = ''): Promise<void> {
    for (const entry of await readdir(resolve(root, prefix), { withFileTypes: true })) {
      const path = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isSymbolicLink()) throw new Error(`site contains symlink: ${path}`);
      if (entry.isDirectory()) await collect(path);
      else if (entry.isFile() && path.endsWith('.html')) pages.push(path);
      else if (!entry.isFile()) throw new Error(`site contains unsupported entry: ${path}`);
    }
  }
  await collect();
  const documents = new Map<string, { ids: Set<string>; links: string[] }>();
  for (const page of pages.sort()) {
    const tree = parse(await readFile(resolve(root, page), 'utf8'));
    const ids = new Set<string>(), links: string[] = [];
    function visit(node: DefaultTreeAdapterTypes.Node): void {
      if ('tagName' in node) {
        const attrs = new Map(node.attrs.map((attribute) => [attribute.name.toLowerCase(), attribute.value]));
        const id = attrs.get('id'); if (id) ids.add(id);
        if (node.tagName === 'a') { const href = attrs.get('href'); if (href !== undefined) links.push(href); const name = attrs.get('name'); if (name) ids.add(name); }
      }
      if ('childNodes' in node) node.childNodes.forEach(visit);
    }
    visit(tree);
    documents.set(page, { ids, links });
  }
  const origin = 'https://bijux.invalid';
  for (const [page, document] of documents) {
    const source = new URL(`${basePath}${page.replace(/index\.html$/, '')}`, origin);
    for (const href of document.links) {
      let target: URL;
      try { target = new URL(href, source); } catch { throw new Error(`invalid site link in ${page}`); }
      if (target.protocol === 'mailto:' || target.protocol === 'tel:') continue;
      if (target.protocol !== 'http:' && target.protocol !== 'https:') throw new Error(`unsupported link scheme in ${page}`);
      if (target.origin !== origin) continue;
      if (!target.pathname.startsWith(basePath)) throw new Error(`site link leaves base path in ${page}: ${href}`);
      let path: string;
      try { path = decodeURIComponent(target.pathname.slice(basePath.length)); } catch { throw new Error(`invalid site link encoding in ${page}`); }
      let destination = !path || path.endsWith('/') ? `${path}index.html` : path;
      let file = resolve(root, destination);
      let part = relative(root, file);
      if (!part || isAbsolute(part) || part === '..' || part.startsWith(`..${sep}`)) throw new Error(`site link escapes output in ${page}`);
      let info;
      try { info = await lstat(file); } catch { info = undefined; }
      if (info?.isDirectory() && !path.endsWith('/')) {
        destination = `${path}/index.html`;
        file = resolve(root, destination);
        part = relative(root, file);
        if (!part || isAbsolute(part) || part === '..' || part.startsWith(`..${sep}`)) throw new Error(`site link escapes output in ${page}`);
        try { info = await lstat(file); } catch { info = undefined; }
      }
      if (!info?.isFile() || info.isSymbolicLink()) throw new Error(`site link target is missing in ${page}: ${href}`);
      if (target.hash && destination.endsWith('.html')) {
        let anchor: string;
        try { anchor = decodeURIComponent(target.hash.slice(1)); } catch { throw new Error(`invalid site fragment in ${page}`); }
        if (anchor && !documents.get(destination)?.ids.has(anchor)) throw new Error(`site link fragment is missing in ${page}: ${href}`);
      }
    }
  }
}
