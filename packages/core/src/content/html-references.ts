import { parseFragment, type DefaultTreeAdapterTypes } from 'parse5';
import type { MarkdownReference } from '../rendering/markdown.js';

/** Record authored references as data; HTML admission remains a separate decision. */
export function authoredHtmlReferences(html: string, firstLine: number | null): MarkdownReference[] {
  const result: MarkdownReference[] = [];
  const fragment = parseFragment(html, { sourceCodeLocationInfo: true });
  const visit = (node: DefaultTreeAdapterTypes.Node): void => {
    if ('tagName' in node && 'attrs' in node) {
      const selected: [string, MarkdownReference['kind']][] = node.tagName === 'a' ? [['href', 'link']]
        : node.tagName === 'img' ? [['src', 'image']]
          : node.tagName === 'video' ? [['src', 'media'], ['poster', 'image']]
            : node.tagName === 'source' ? [['src', 'media']]
              : node.tagName === 'track' ? [['src', 'caption']] : [];
      for (const [attribute, kind] of selected) {
        const value = node.attrs.find((item) => item.name === attribute)?.value;
        if (value === undefined) continue;
        const local = node.sourceCodeLocation?.startLine;
        result.push({ kind, destination: value, line: firstLine === null || local === undefined ? null : firstLine + local - 1, origin: 'html' });
      }
    }
    if ('childNodes' in node) node.childNodes.forEach(visit);
  };
  visit(fragment);
  return result;
}
