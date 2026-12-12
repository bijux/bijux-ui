const characters = '[\\p{L}\\p{N} ,._:/()?+\\-]';
const quoted = `"${characters}{1,200}"`;
const plain = `${characters}{1,200}`;
const node = `[A-Za-z][A-Za-z0-9_]*(?:\\[(?:${quoted}|${plain})\\]|\\{${quoted}\\})?`;
const edge = new RegExp(`^${node}\\s*(?:-->\\|${plain}\\||-->|---|-\\.\\s*(?:${quoted}|${plain})\\s*\\.->)\\s*${node}$`, 'u');

/** Admit only the bounded flowchart subset supported by the browser renderer. */
export function isAdmittedDiagram(source: string): boolean {
  if (source.length > 50_000) return false;
  const lines = source.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const heading = lines[0] ?? '';
  const edges = lines.slice(1);
  return /^(?:graph|flowchart)\s+(?:LR|RL|TB|TD|BT)$/.test(heading)
    && edges.length > 0 && edges.length <= 500 && edges.every((line) => edge.test(line));
}
