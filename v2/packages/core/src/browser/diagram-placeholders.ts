/** Replace literal placeholder brackets before Mermaid parses authored labels. */
export function prepareDiagramLabels(source: string): string {
  return source.replace(/"([^"\r\n]*)"/g, (_match, label: string) => `"${label.replaceAll('<', '‹').replaceAll('>', '›')}"`);
}

/** Restore brackets as text nodes after the generated SVG has been sanitized. */
export function restoreDiagramLabels(svg: SVGElement, source: string): void {
  const found = new Set<string>();
  for (const text of svg.querySelectorAll('text')) {
    const walker = document.createTreeWalker(text, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      walker.currentNode.nodeValue = (walker.currentNode.nodeValue ?? '').replaceAll('‹', '<').replaceAll('›', '>');
    }
    for (const match of (text.textContent ?? '').matchAll(/<[A-Za-z0-9_-]{1,60}>/g)) found.add(match[0]);
  }
  for (const match of source.matchAll(/<[A-Za-z0-9_-]{1,60}>/g)) {
    if (!found.has(match[0])) throw new Error('diagram placeholder is missing');
  }
}
