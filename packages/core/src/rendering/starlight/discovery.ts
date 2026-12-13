import { readFile, readdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { parse, type DefaultTreeAdapterTypes } from 'parse5';

/** Preview output must not ask search engines to discover or index its pages. */
export async function validatePreviewDiscovery(output: string): Promise<void> {
  async function walk(prefix = ''): Promise<void> {
    for (const entry of await readdir(resolve(output, prefix), { withFileTypes: true })) {
      const path = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) { await walk(path); continue; }
      if (!entry.isFile()) continue;
      if (/^(?:robots\.txt|sitemap(?:-index|-\d+)?\.xml)$/i.test(entry.name)) throw new Error(`preview contains discovery policy: ${path}`);
      if (!path.endsWith('.html')) continue;
      const document = parse(await readFile(resolve(output, path), 'utf8'));
      let noindex = false;
      function visit(node: DefaultTreeAdapterTypes.Node, inHead = false): void {
        if ('tagName' in node) {
          inHead ||= node.tagName === 'head';
          const attrs = new Map(node.attrs.map((attribute) => [attribute.name.toLowerCase(), attribute.value]));
          if (node.tagName === 'link' && /(?:^|\s)sitemap(?:\s|$)/i.test(attrs.get('rel') ?? '')) throw new Error(`preview advertises a sitemap: ${path}`);
          if (inHead && node.tagName === 'meta' && (attrs.get('name') ?? '').toLowerCase() === 'robots'
              && (attrs.get('content') ?? '').toLowerCase().split(/[\s,]+/).includes('noindex')) noindex = true;
        }
        if ('childNodes' in node) node.childNodes.forEach((child) => visit(child, inHead));
      }
      visit(document);
      if (!noindex) throw new Error(`preview page lacks noindex: ${path}`);
    }
  }
  await walk();
}
