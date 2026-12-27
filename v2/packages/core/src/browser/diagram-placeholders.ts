/** Replace literal placeholder brackets before Mermaid parses authored labels. */
export function prepareDiagramLabels(source: string): string {
  return source.replace(/"([^"\r\n]*)"/g, (_match, label: string) => `"${label.replace(/<br\/>|[<>]/g, (part) => part === '<br/>' ? part : part === '<' ? '‹' : '›')}"`);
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
  // An arrow such as <--> is syntax, not a quoted text placeholder.
  for (const label of source.matchAll(/"([^"\r\n]*)"/g)) {
    for (const match of (label[1] ?? '').matchAll(/<[A-Za-z0-9_-]{1,60}>/g)) {
      if (!found.has(match[0])) throw new Error('diagram placeholder is missing');
    }
  }
}
