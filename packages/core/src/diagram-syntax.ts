const label = '"[A-Za-z0-9 ,._:/()\\-]{1,200}"';
const node = `[A-Za-z][A-Za-z0-9_]*(?:\\[${label}\\])?`;
const edge = new RegExp(`^${node}\\s*(?:-->|---|-\\.\\s*${label}\\s*\\.->)\\s*${node}$`);

/** Admit only the bounded flowchart subset supported by the browser renderer. */
export function isAdmittedDiagram(source: string): boolean {
  if (source.length > 50_000) return false;
  const lines = source.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const heading = lines[0] ?? '';
  const edges = lines.slice(1);
  return /^(?:graph|flowchart)\s+(?:LR|RL|TB|TD|BT)$/.test(heading)
    && edges.length > 0 && edges.length <= 500 && edges.every((line) => edge.test(line));
}
