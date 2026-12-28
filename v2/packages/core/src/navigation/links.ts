import { posix } from 'node:path';
import { parse, serialize, type DefaultTreeAdapterTypes } from 'parse5';

export interface LinkPage {
  source: string;
  output: string;
  html: string;
}

export interface ResolvedReference {
  kind: 'page' | 'asset' | 'image' | 'video' | 'caption' | 'external-link' | 'external-image';
  original: string;
  target: string;
  rendered: string;
  fragment: string | null;
}

export interface ResolvedLinkPage extends LinkPage { resolvedReferences: ResolvedReference[] }

type Element = DefaultTreeAdapterTypes.Element;

const attribute = (element: Element, name: string): string | undefined => element.attrs.find((item) => item.name === name)?.value;

function ariaHidden(element: Element): boolean {
  let node: DefaultTreeAdapterTypes.Node | null = element;
  while (node) {
    if ('attrs' in node && attribute(node, 'aria-hidden')?.toLowerCase() === 'true') return true;
    node = 'parentNode' in node ? node.parentNode : null;
  }
  return false;
}

/** Guard static text alternatives; the browser remains the accessibility-name authority. */
function staticLabelText(node: DefaultTreeAdapterTypes.Node, includeHidden: boolean): string {
  if ('value' in node && node.nodeName === '#text') return node.value;
  if ('attrs' in node) {
    if (!includeHidden && attribute(node, 'aria-hidden')?.toLowerCase() === 'true') return '';
    const explicit = attribute(node, 'aria-label');
    if (explicit?.trim()) return explicit;
    if (node.tagName === 'img') return attribute(node, 'alt') ?? '';
    if (node.tagName === 'br') return ' ';
  }
  const text = 'childNodes' in node ? node.childNodes.map((child) => staticLabelText(child, includeHidden)).join('') : '';
  return text.trim() || ('attrs' in node ? attribute(node, 'title') ?? '' : '');
}

/** Resolve and validate local links against the complete generated page inventory. */
export function resolveSiteLinks(pages: LinkPage[], imagePaths: string[], videoPaths: string[], captionPaths: string[], basePath: string): ResolvedLinkPage[] {
  const images = new Set(imagePaths);
  const videos = new Set(videoPaths);
  const captions = new Set(captionPaths);
  const documents = new Map<string, { page: LinkPage; tree: DefaultTreeAdapterTypes.Document; ids: Map<string, Element>; links: Element[]; images: Element[]; media: Element[]; labelled: Element[]; contentElements: Set<Element>; references: ResolvedReference[] }>();
  for (const page of pages) {
    const tree = parse(page.html);
    const ids = new Map<string, Element>();
    const links: Element[] = [];
    const imageElements: Element[] = [];
    const media: Element[] = [];
    const labelled: Element[] = [];
    const contentElements = new Set<Element>();
    const visit = (node: DefaultTreeAdapterTypes.Node, insideMain = false): void => {
      const content = insideMain || ('tagName' in node && node.tagName === 'main');
      if ('attrs' in node) {
        if (content) contentElements.add(node);
        const id = node.attrs.find((attribute) => attribute.name === 'id')?.value;
        if (id !== undefined) {
          if (ids.has(id)) throw new Error(`duplicate id in ${page.source}: ${id}`);
          ids.set(id, node);
        }
        if (node.tagName === 'a') links.push(node);
        if (node.tagName === 'img') imageElements.push(node);
        if (node.tagName === 'video' || node.tagName === 'source' || node.tagName === 'track') media.push(node);
        if (node.attrs.some((attribute) => attribute.name === 'aria-labelledby')) labelled.push(node);
      }
      if ('childNodes' in node) node.childNodes.forEach((child) => visit(child, content));
    };
    visit(tree);
    documents.set(page.source, { page, tree, ids, links, images: imageElements, media, labelled, contentElements, references: [] });
  }
  for (const current of documents.values()) {
    const localPath = (path: string): string => {
      const origin = path.startsWith('/') ? '' : posix.dirname(current.page.source);
      const relativePath = path.startsWith(basePath) ? path.slice(basePath.length) : path.replace(/^\/+/, '');
      const result = posix.normalize(posix.join(origin, relativePath));
      if (result === '..' || result.startsWith('../')) throw new Error(`link leaves source: ${path}`);
      return result;
    };
    for (const element of current.labelled) {
      const labels = element.attrs.find((attribute) => attribute.name === 'aria-labelledby')?.value.trim().split(/\s+/) ?? [];
      if (!labels.length || labels.some((label) => !current.ids.has(label))) throw new Error('aria-labelledby refers to a missing id');
    }
    for (const element of current.media) {
      if (element.tagName === 'video') {
        if (!element.attrs.some((attribute) => attribute.name === 'controls')) throw new Error('video controls are required');
        const labelledBy = attribute(element, 'aria-labelledby');
        const name = labelledBy === undefined ? attribute(element, 'aria-label') ?? '' : labelledBy.trim().split(/\s+/).map((id) => {
          const label = current.ids.get(id)!;
          return staticLabelText(label, ariaHidden(label));
        }).join(' ');
        if (ariaHidden(element) || !name.trim()) throw new Error('video accessible name must resolve to nonempty text');
        if (!element.attrs.some((attribute) => attribute.name === 'src') && !element.childNodes.some((child) => 'tagName' in child && child.tagName === 'source')) throw new Error('local video source is required');
        const defaults = element.childNodes.filter((child) => 'tagName' in child && child.tagName === 'track' && child.attrs.some((attribute) => attribute.name === 'default'));
        if (defaults.length > 1) throw new Error('only one default caption track is allowed');
      } else if (!element.parentNode || !('tagName' in element.parentNode) || element.parentNode.tagName !== 'video') {
        throw new Error('media source or track must be inside a video');
      }
      for (const attribute of element.attrs.filter((item) => item.name === 'src' || item.name === 'poster')) {
        const original = attribute.value;
        if (/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(attribute.value) || /[?#]/.test(attribute.value)) throw new Error(element.tagName === 'track' ? 'local caption assets are required' : 'local video assets are required');
        let decoded: string;
        try { decoded = decodeURIComponent(attribute.value); } catch { throw new Error(`invalid local ${element.tagName === 'track' ? 'caption' : 'video'} asset encoding`); }
        const path = localPath(decoded);
        const allowed = attribute.name === 'poster' ? images : element.tagName === 'track' ? captions : videos;
        if (!allowed.has(path)) throw new Error(`missing or unsupported local ${element.tagName === 'track' ? 'caption' : 'video'} asset: ${attribute.value}`);
        attribute.value = posix.relative(posix.dirname(current.page.output), path);
        if (current.contentElements.has(element)) current.references.push({ kind: attribute.name === 'poster' ? 'image' : element.tagName === 'track' ? 'caption' : 'video', original, target: path, rendered: attribute.value, fragment: null });
      }
      if ((element.tagName === 'source' || element.tagName === 'track') && !element.attrs.some((attribute) => attribute.name === 'src')) throw new Error(`local ${element.tagName === 'track' ? 'caption' : 'video'} source is required`);
      if (element.tagName === 'track') {
        const value = (name: string) => element.attrs.find((attribute) => attribute.name === name)?.value ?? '';
        if (!['captions', 'subtitles'].includes(value('kind')) || !/^[A-Za-z]{2,8}(?:-[A-Za-z0-9]{1,8})*$/.test(value('srclang')) || !value('label').trim()) throw new Error('caption track requires a kind, language and label');
      }
    }
    for (const image of current.images) {
      const attribute = image.attrs.find((item) => item.name === 'src');
      if (!attribute) throw new Error('image source is missing');
      const original = attribute.value;
      if (/^https?:/i.test(attribute.value)) {
        if (current.contentElements.has(image)) current.references.push({ kind: 'external-image', original, target: original, rendered: original, fragment: null });
        continue;
      }
      if (/[?#]/.test(attribute.value) || attribute.value.startsWith('//')) throw new Error(`unsupported image destination: ${attribute.value}`);
      let decoded: string;
      try { decoded = decodeURIComponent(attribute.value); } catch { throw new Error(`invalid image encoding: ${attribute.value}`); }
      const source = localPath(decoded);
      if (!images.has(source)) throw new Error(`missing or unsupported local image: ${attribute.value}`);
      attribute.value = posix.relative(posix.dirname(current.page.output), source);
      if (current.contentElements.has(image)) current.references.push({ kind: 'image', original, target: source, rendered: attribute.value, fragment: null });
    }
    for (const link of current.links) {
      const attribute = link.attrs.find((item) => item.name === 'href');
      if (!attribute) continue;
      const href = attribute.value;
      if (/^(https?:|mailto:)/i.test(href)) {
        if (current.contentElements.has(link)) current.references.push({ kind: 'external-link', original: href, target: href, rendered: href, fragment: null });
        continue;
      }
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
        if (images.has(sourcePath) || videos.has(sourcePath) || captions.has(sourcePath)) {
          if (separator >= 0) throw new Error(`asset link fragments are unsupported: ${href}`);
          attribute.value = posix.relative(posix.dirname(current.page.output), sourcePath);
          if (current.contentElements.has(link)) current.references.push({ kind: 'asset', original: href, target: sourcePath, rendered: attribute.value, fragment: null });
          continue;
        }
        if (decodedPath.endsWith('/') || sourcePath === '.') sourcePath = posix.join(sourcePath, 'index.md');
        if (sourcePath.endsWith('/index.html') || sourcePath === 'index.html') sourcePath = sourcePath.slice(0, -5) + '.md';
        const found = documents.get(sourcePath);
        if (!found) throw new Error(`missing or unsupported local page: ${href}`);
        target = found;
      }
      if (decodedFragment && !target.ids.has(decodedFragment)) throw new Error(`missing anchor: ${href}`);
      if (!decodedPath && separator >= 0) {
        if (current.contentElements.has(link)) current.references.push({ kind: 'page', original: href, target: target.page.source, rendered: href, fragment: decodedFragment });
        continue;
      }
      const route = posix.relative(posix.dirname(current.page.output), posix.dirname(target.page.output));
      attribute.value = `${route ? `${route}/` : './'}${separator >= 0 ? `#${fragment}` : ''}`;
      if (current.contentElements.has(link)) current.references.push({ kind: 'page', original: href, target: target.page.source, rendered: attribute.value, fragment: separator >= 0 ? decodedFragment : null });
    }
  }
  return [...documents.values()].map(({ page, tree, references }) => ({ ...page, html: serialize(tree), resolvedReferences: references }));
}
