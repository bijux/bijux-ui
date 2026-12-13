import { posix } from 'node:path';
import type { InspectedDocument, InspectedInput } from './inspection.js';
import type { MarkdownReference } from '../rendering/markdown.js';

export interface InspectedReference extends MarkdownReference {
  source: string;
  target: string | null;
  status: 'present' | 'excluded' | 'missing' | 'external' | 'unresolved';
}

/** Classify source references without treating their presence as publication admission. */
export function inventoryReferences(documents: InspectedDocument[], inputs: InspectedInput[]): InspectedReference[] {
  const known = new Map(inputs.map((input) => [input.path, input]));
  return documents.flatMap((document) => document.references.map((reference): InspectedReference => {
    const base = { ...reference, source: document.path, target: null };
    const destination = reference.destination;
    if (/^(?:https?:|mailto:)/i.test(destination)) return { ...base, status: 'external' };
    if (/^(?:[a-z][a-z0-9+.-]*:|\/\/|\/)/i.test(destination) || destination.includes('?') || destination.includes('\\')) {
      return { ...base, status: 'unresolved' };
    }
    const hash = destination.indexOf('#');
    const raw = hash < 0 ? destination : destination.slice(0, hash);
    let path: string;
    try { path = decodeURIComponent(raw); } catch { return { ...base, status: 'unresolved' }; }
    if (/%2f|%5c/i.test(raw) || path.includes('\\') || path.includes('\0')) return { ...base, status: 'unresolved' };
    // Authored HTML on a non-index page can use output-relative rather than source-relative URLs.
    if (path && reference.origin === 'html' && posix.basename(document.path) !== 'index.md') return { ...base, status: 'unresolved' };
    let target = path ? posix.normalize(posix.join(posix.dirname(document.path), path)) : document.path;
    if (target === '..' || target.startsWith('../') || target.startsWith('/')) return { ...base, status: 'unresolved' };
    if (path.endsWith('/')) {
      const directory = target.replace(/\/$/, '');
      const candidates = [`${directory}.md`, posix.join(directory, 'index.md')].filter((candidate) => known.has(candidate));
      if (candidates.length !== 1) return { ...base, target, status: 'unresolved' };
      target = candidates[0]!;
    }
    if (target.endsWith('/index.html') || target === 'index.html') target = `${target.slice(0, -5)}.md`;
    const input = known.get(target);
    if (!input) {
      // Extensionless and HTML links may name generated routes rather than source files.
      if (reference.kind === 'link' && (!posix.extname(target) || target.endsWith('.html'))) return { ...base, target, status: 'unresolved' };
      return { ...base, target, status: 'missing' };
    }
    if (input.scope === 'legacy-excluded') return { ...base, target, status: 'excluded' };
    if (input.kind === 'unresolved' || input.kind === 'symlink') return { ...base, target, status: 'unresolved' };
    return { ...base, target, status: 'present' };
  }));
}
