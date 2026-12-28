import { mkdir, mkdtemp, realpath, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

export async function searchConsumer(count: number): Promise<string> {
  const parent = resolve('artifacts/search-controls');
  await mkdir(parent, { recursive: true });
  const project = await realpath(await mkdtemp(resolve(parent, 'consumer-')));
  await mkdir(resolve(project, 'docs'));
  await writeFile(resolve(project, 'package.json'), JSON.stringify({ bijux: { docs: { base_path: '/preview/' } } }));
  await writeFile(resolve(project, 'docs/index.md'), '# Introduction\n');
  for (let index = 1; index <= count; index++) {
    const number = String(index).padStart(2, '0');
    await writeFile(resolve(project, `docs/record-${number}.md`), `# Record ${number}\n\nsharedneedle unique-${number}\n`);
  }
  return project;
}
