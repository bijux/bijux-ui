import { parseFragment, type DefaultTreeAdapterTypes } from 'parse5';

const blocks = new Set(['blockquote', 'br', 'details', 'div', 'figcaption', 'figure', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'li', 'p', 'pre', 'section', 'summary', 'td', 'th']);

/** Extract text from admitted content, before site chrome and route rewriting are added. */
export function contentSearchText(html: string): string {
  const text: string[] = [];
  const visit = (node: DefaultTreeAdapterTypes.Node): void => {
    const block = 'tagName' in node && blocks.has(node.tagName);
    if (block) text.push(' ');
    if (node.nodeName === '#text' && 'value' in node) text.push(node.value);
    if ('childNodes' in node) node.childNodes.forEach(visit);
    if (block) text.push(' ');
  };
  visit(parseFragment(html));
  return text.join('').replace(/\s+/g, ' ').trim();
}
