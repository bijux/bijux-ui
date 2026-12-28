import { mkdir, mkdtemp, realpath, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

export const literalLabels = [
  'Research R$&D', 'Budget $$', 'Prefix $`', "Suffix $'", 'Quotes "double" and \'single\'',
  '<script>globalThis.labelExecuted=true</script> & <img src=x onerror="globalThis.labelExecuted=true">',
];

/** Share actual native manifest and page inputs between CLI and browser controls. */
export async function labelConsumer(basePath: string): Promise<string> {
  const parent = resolve('artifacts/navigation-label-controls');
  await mkdir(parent, { recursive: true });
  const project = await realpath(await mkdtemp(resolve(parent, 'consumer-')));
  await mkdir(resolve(project, 'docs/guide'), { recursive: true });
  await mkdir(resolve(project, 'docs/private'));
  await writeFile(resolve(project, 'docs/index.md'), '# Home\n');
  await writeFile(resolve(project, 'docs/unlisted.md'), '# Ordinary unlisted page\n');
  await writeFile(resolve(project, 'docs/.hidden.md'), '# Hidden source\n');
  await writeFile(resolve(project, 'docs/private/secret.md'), '# Excluded source\n');
  const children = [];
  for (const [index, label] of literalLabels.entries()) {
    await writeFile(resolve(project, `docs/guide/page-${index}.md`), `---\ntitle: ${JSON.stringify(label)}\n---\n# Guide ${index}\n\n## Ålder evidence\n`);
    children.push({ label: `Section ${label}`, children: [{ label, page: `guide/page-${index}.md#%C3%A5lder-evidence` }] });
  }
  await writeFile(resolve(project, 'package.json'), JSON.stringify({ bijux: { docs: { base_path: basePath,
    navigation: [{ label: 'Ordinary & research', children }], scope: { exclude: ['/private/'] } } } }));
  return project;
}
