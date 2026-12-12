/** Preserve word boundaries in wrapped SVG text when they match the diagram source. */
export function restoreLabelSpacing(svg: SVGElement, source: string): void {
  for (const text of svg.querySelectorAll('text')) {
    const rows = [...text.children].filter((child) => child.matches('tspan.text-outer-tspan.row'));
    if (rows.length < 2) continue;
    const label = rows.map((row) => (row.textContent ?? '').trim()).join(' ');
    if (!source.includes(label)) throw new Error('wrapped diagram label cannot be verified');
    for (const row of rows.slice(1)) {
      const spacer = document.createElementNS('http://www.w3.org/2000/svg', 'tspan');
      spacer.setAttribute('font-size', '0');
      spacer.setAttribute('data-bijux-label-space', '');
      spacer.textContent = ' ';
      text.insertBefore(spacer, row);
    }
  }
}
