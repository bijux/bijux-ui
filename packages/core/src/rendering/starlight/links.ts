import { visit } from 'unist-util-visit';
import type { Root, Link, Definition } from 'mdast';

/** Preserve the hub's directory-index links when they are rendered as routes. */
export function rewriteDirectoryIndexLinks() {
  return (tree: Root): void => { visit(tree, (node) => {
    if (node.type !== 'link' && node.type !== 'definition') return;
    const reference = node as Link | Definition;
    const separator = reference.url.search(/[?#]/);
    const path = separator < 0 ? reference.url : reference.url.slice(0, separator);
    const suffix = separator < 0 ? '' : reference.url.slice(separator);
    if (path === 'index.md') reference.url = `./${suffix}`;
    else if (path.endsWith('/index.md')) reference.url = path.slice(0, -'index.md'.length) + suffix;
  }); };
}
