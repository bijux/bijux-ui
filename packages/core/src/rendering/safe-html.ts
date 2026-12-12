import { parseFragment, serialize, type DefaultTreeAdapterTypes } from 'parse5';
import sanitizeHtml from 'sanitize-html';

function normalizedWithoutComments(html: string): string {
  const fragment = parseFragment(html);
  const strip = (node: DefaultTreeAdapterTypes.ParentNode): void => {
    node.childNodes = node.childNodes.filter((child) => child.nodeName !== '#comment');
    for (const child of node.childNodes) if ('childNodes' in child) strip(child);
  };
  strip(fragment);
  return serialize(fragment);
}

/** Refuse markup if sanitization would change its effective structure. */
export function admitHtml(html: string): string {
  const clean = sanitizeHtml(html, {
    allowedTags: ['a', 'abbr', 'b', 'blockquote', 'br', 'code', 'del', 'div', 'em', 'figcaption', 'figure', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'hr', 'i', 'img', 'li', 'ol', 'p', 'pre', 's', 'section', 'source', 'span', 'strong', 'sup', 'table', 'tbody', 'td', 'th', 'thead', 'tr', 'track', 'ul', 'video'],
    allowedAttributes: { '*': ['id', 'class', 'title', 'aria-label', 'aria-hidden', 'aria-labelledby'], a: ['href', { name: 'role', values: ['doc-noteref', 'doc-backlink'] }], section: [{ name: 'role', values: ['doc-endnotes'] }], img: ['src', 'alt', 'width', 'height'], video: ['controls', 'muted', 'playsinline', 'loop', 'src', 'poster', { name: 'preload', values: ['none', 'metadata', 'auto'] }], source: ['src', { name: 'type', values: ['video/mp4'] }], track: ['src', 'srclang', 'label', 'default', { name: 'kind', values: ['captions', 'subtitles'] }] },
    allowedSchemes: ['http', 'https', 'mailto'],
    allowedSchemesByTag: { img: ['http', 'https'] },
    allowProtocolRelative: false,
  });
  if (normalizedWithoutComments(html) !== normalizedWithoutComments(clean)) {
    throw new Error('authored HTML contains unsupported or unsafe markup');
  }
  return clean;
}
