import { parseFragment, serialize, type DefaultTreeAdapterTypes } from 'parse5';
import sanitizeHtml from 'sanitize-html';
import { documentLanguage } from '../configuration/language.js';

/** Keep generated task checkboxes distinct from form controls authored as HTML. */
export function hasAuthoredControl(html: string): boolean {
  const visit = (node: DefaultTreeAdapterTypes.Node): boolean =>
    ('tagName' in node && node.tagName === 'input') || ('childNodes' in node && node.childNodes.some(visit));
  return visit(parseFragment(html));
}

/** Isolate authored text from markup attributes and literal code before syntax checks. */
export function htmlProse(html: string): { text: string; markdownAttribute: boolean } {
  const chunks: string[] = [];
  let markdownAttribute = false;
  const visit = (node: DefaultTreeAdapterTypes.Node): void => {
    if ('attrs' in node && node.attrs.some((attribute) => attribute.name === 'markdown')) markdownAttribute = true;
    if ('tagName' in node && (node.tagName === 'code' || node.tagName === 'pre')) { chunks.push(' '); return; }
    if (node.nodeName === '#text' && 'value' in node) chunks.push(node.value);
    if ('childNodes' in node) node.childNodes.forEach(visit);
  };
  visit(parseFragment(html));
  return { text: chunks.join(''), markdownAttribute };
}

function normalizedWithoutComments(html: string): string {
  const fragment = parseFragment(html);
  const strip = (node: DefaultTreeAdapterTypes.ParentNode): void => {
    if ('attrs' in node) for (const attribute of node.attrs) {
      if (attribute.name === 'lang') documentLanguage(attribute.value, 'authored HTML language');
    }
    node.childNodes = node.childNodes.filter((child) => child.nodeName !== '#comment');
    for (const child of node.childNodes) if ('childNodes' in child) strip(child);
  };
  strip(fragment);
  return serialize(fragment);
}

/** Refuse markup if sanitization would change its effective structure. */
export function admitHtml(html: string): string {
  const clean = sanitizeHtml(html, {
    allowedTags: ['a', 'abbr', 'b', 'blockquote', 'br', 'code', 'dd', 'del', 'details', 'div', 'dl', 'dt', 'em', 'figcaption', 'figure', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'hr', 'i', 'img', 'input', 'label', 'li', 'ol', 'p', 'pre', 's', 'section', 'source', 'span', 'strong', 'sub', 'summary', 'sup', 'table', 'tbody', 'td', 'th', 'thead', 'tr', 'track', 'ul', 'video'],
    allowedAttributes: { '*': ['id', 'lang', 'class', 'title', 'aria-label', 'aria-hidden', 'aria-labelledby'], a: ['href', { name: 'role', values: ['doc-noteref', 'doc-backlink'] }], div: [{ name: 'role', values: ['region'] }, { name: 'tabindex', values: ['0'] }], details: ['open'], section: [{ name: 'role', values: ['doc-endnotes'] }], img: ['src', 'alt', 'width', 'height'], input: [{ name: 'type', values: ['checkbox'] }, 'checked', 'disabled'], video: ['controls', 'muted', 'playsinline', 'loop', 'src', 'poster', { name: 'preload', values: ['none', 'metadata', 'auto'] }], source: ['src', { name: 'type', values: ['video/mp4'] }], track: ['src', 'srclang', 'label', 'default', { name: 'kind', values: ['captions', 'subtitles'] }] },
    exclusiveFilter: (frame) => frame.tag === 'input' && (frame.attribs.type !== 'checkbox' || !('disabled' in frame.attribs)),
    allowedSchemes: ['http', 'https', 'mailto'],
    allowedSchemesByTag: { img: ['http', 'https'] },
    allowProtocolRelative: false,
  });
  if (normalizedWithoutComments(html) !== normalizedWithoutComments(clean)) {
    throw new Error('authored HTML contains unsupported or unsafe markup');
  }
  return clean;
}
