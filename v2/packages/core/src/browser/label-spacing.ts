/** Preserve word boundaries in wrapped SVG text when they match the diagram source. */
export function restoreLabelSpacing(svg: SVGElement, source: string): void {
  for (const text of svg.querySelectorAll('text')) {
    const rows = [...text.children].filter((child) => child.matches('tspan.text-outer-tspan.row'));
    if (rows.length < 2) continue;
    const parts = rows.map((row) => (row.textContent ?? '').trim());
    if (parts.some((part) => !part) || parts.length > 200) throw new Error('wrapped diagram label cannot be verified');
    let spaces: boolean[] | undefined;
    let attempts = 0;
    for (let start = source.indexOf(parts[0]!); start >= 0; start = source.indexOf(parts[0]!, start + 1)) {
      if (++attempts > 1000) throw new Error('wrapped diagram label is ambiguous');
      let cursor = start + parts[0]!.length;
      const candidate: boolean[] = [];
      for (const part of parts.slice(1)) {
        const lineBreak = source.startsWith('<br/>', cursor);
        const space = lineBreak || source[cursor] === ' ';
        if (lineBreak) cursor += '<br/>'.length;
        else if (space) cursor += 1;
        if (!source.startsWith(part, cursor)) break;
        cursor += part.length;
        candidate.push(space);
      }
      if (candidate.length !== parts.length - 1) continue;
      if (spaces && JSON.stringify(spaces) !== JSON.stringify(candidate)) throw new Error('wrapped diagram label is ambiguous');
      spaces = candidate;
    }
    if (!spaces) throw new Error('wrapped diagram label cannot be verified');
    for (const [index, row] of rows.slice(1).entries()) {
      if (!spaces[index]) continue;
      const spacer = document.createElementNS('http://www.w3.org/2000/svg', 'tspan');
      spacer.setAttribute('font-size', '0');
      spacer.setAttribute('data-bijux-label-space', '');
      spacer.textContent = ' ';
      text.insertBefore(spacer, row);
    }
  }
}
