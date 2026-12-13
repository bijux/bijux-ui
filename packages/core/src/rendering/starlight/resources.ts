import { lstat, readFile, readdir } from 'node:fs/promises';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { parse, type DefaultTreeAdapterTypes } from 'parse5';

/** Check active resource references in generated HTML before an adapter build can succeed. */
export async function validateSiteResources(output: string, basePath: string): Promise<void> {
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
  const host = 'https://bijux.invalid';
  for (const page of pages.sort()) {
    const document = parse(await readFile(resolve(root, page), 'utf8'));
    const pageUrl = new URL(`${basePath}${page.replace(/index\.html$/, '')}`, host);
    const urls: string[] = [];
    function visit(node: DefaultTreeAdapterTypes.Node): void {
      if ('tagName' in node) {
        const attrs = new Map(node.attrs.map((attribute) => [attribute.name.toLowerCase(), attribute.value]));
        if ([...attrs.keys()].some((name) => name.startsWith('on'))) throw new Error(`event handler in generated site: ${page}`);
        if (node.tagName === 'iframe' || node.tagName === 'object' || node.tagName === 'embed') throw new Error(`embedded active content in generated site: ${page}`);
        if (attrs.has('srcset')) throw new Error(`unsupported responsive resource in generated site: ${page}`);
        if (['img', 'script', 'audio', 'video', 'source', 'track'].includes(node.tagName)) {
          for (const attribute of ['src', 'poster']) { const value = attrs.get(attribute); if (value) urls.push(value); }
        }
        if (node.tagName === 'link' && /(?:^|\s)(?:stylesheet|icon|preload|modulepreload)(?:\s|$)/i.test(attrs.get('rel') ?? '')) {
          const href = attrs.get('href'); if (href) urls.push(href);
        }
      }
      if ('childNodes' in node) node.childNodes.forEach(visit);
    }
    visit(document);
    for (const reference of urls) {
      let url: URL;
      try { url = new URL(reference, pageUrl); } catch { throw new Error(`invalid site resource in ${page}`); }
      if (url.origin !== host || !url.pathname.startsWith(basePath)) throw new Error(`unapproved site resource in ${page}: ${reference}`);
      let path: string;
      try { path = decodeURIComponent(url.pathname.slice(basePath.length)); } catch { throw new Error(`invalid site resource encoding in ${page}`); }
      const target = resolve(root, path);
      const part = relative(root, target);
      if (!part || isAbsolute(part) || part === '..' || part.startsWith(`..${sep}`)) throw new Error(`site resource escapes output in ${page}`);
      let info;
      try { info = await lstat(target); } catch { throw new Error(`site resource is missing in ${page}: ${reference}`); }
      if (!info.isFile() || info.isSymbolicLink()) throw new Error(`site resource is not a regular file in ${page}: ${reference}`);
    }
  }
}
