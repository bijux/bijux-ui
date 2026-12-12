import { parse, type DefaultTreeAdapterTypes } from 'parse5';
import { posix } from 'node:path';

type SearchPage = { output: string; label: string; html: string };

/** Index rendered main-content text in deterministic source-tree order. */
export function searchIndex(pages: SearchPage[]): string {
  const blocks = new Set(['blockquote', 'br', 'div', 'figcaption', 'figure', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'li', 'p', 'pre', 'section', 'td', 'th']);
  const entries = pages.map((page) => {
    const tree = parse(page.html);
    const text: string[] = [];
    const visit = (node: DefaultTreeAdapterTypes.Node, insideMain: boolean): void => {
      const main = insideMain || ('tagName' in node && node.tagName === 'main');
      const block = main && 'tagName' in node && blocks.has(node.tagName);
      if (block) text.push(' ');
      if (main && node.nodeName === '#text' && 'value' in node) text.push(node.value);
      if ('childNodes' in node) node.childNodes.forEach((child) => visit(child, main));
      if (block) text.push(' ');
    };
    visit(tree, false);
    const directory = posix.dirname(page.output);
    return { title: page.label, href: directory === '.' ? './' : `${directory}/`, text: text.join('').replace(/\s+/g, ' ').trim() };
  });
  const result = JSON.stringify(entries).replaceAll('&', '\\u0026').replaceAll('<', '\\u003c').replaceAll('>', '\\u003e') + '\n';
  if (Buffer.byteLength(result, 'utf8') > 26_214_400) throw new Error('search index exceeds size limit');
  return result;
}
