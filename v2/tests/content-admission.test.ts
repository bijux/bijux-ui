import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { buildSite } from '@bijux/ui-core';

async function fixture(): Promise<string> {
  const parent = resolve('artifacts/content-admission');
  await mkdir(parent, { recursive: true });
  const project = await mkdtemp(resolve(parent, 'consumer-'));
  await mkdir(resolve(project, 'docs'));
  return project;
}

const diagram = (lines: string[]): string => `\`\`\`mermaid\nflowchart LR\n${lines.join('\n')}\n\`\`\`\n`;

test('all admitted flowchart edge forms share the complete build edge budget', async () => {
  const forms = ['A --> B', 'A --- B', 'A <--> B', 'A -- label --> B', 'A -. label .-> B', 'A -->|label| B'];
  const before = Array.from({ length: 249 }, () => 'A --> B --> C');
  for (const [index, edge] of forms.entries()) {
    const project = await fixture();
    const exact = diagram([...before, edge, 'C --> D']);
    await writeFile(resolve(project, 'docs/index.md'), '# Limit\n\n' + exact);
    await buildSite(project, 'artifacts/site');
    await writeFile(resolve(project, 'docs/index.md'), '# Over limit\n\n' + diagram([...before, edge, 'C --> D', 'D --- A']));
    await assert.rejects(buildSite(project, `artifacts/over-limit-${index}`), /diagram|Mermaid/i);
  }
  const project = await fixture();
  await writeFile(resolve(project, 'docs/index.md'), '# Limit\n\n' + diagram([...before, 'A --- B', 'C --> D']));
  await buildSite(project, 'artifacts/site');
  await writeFile(resolve(project, 'docs/index.md'), '# Over limit\n\n' + diagram([...before, 'A --- B', 'C --> D', 'D --- A']));
  await assert.rejects(buildSite(project, 'artifacts/over-limit'), /diagram|Mermaid/i);
});

test('standalone labels and group syntax do not consume diagram edges', async () => {
  const exact = Array.from({ length: 250 }, () => 'A --> B --> C');
  for (const lines of [[...exact, 'D["literal --- text"]'], ['subgraph Owner["not an --- edge"]', ...exact, 'end']]) {
    const project = await fixture();
    await writeFile(resolve(project, 'docs/index.md'), '# Label\n\n' + diagram(lines));
    await buildSite(project, 'artifacts/site');
  }
});
