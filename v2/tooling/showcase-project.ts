import { cp, mkdir, mkdtemp, realpath, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

/** Prepare the repository showcase as an isolated consumer project. */
export async function prepareShowcase(): Promise<string> {
  const parent = resolve('artifacts/showcase-previews');
  await mkdir(parent, { recursive: true });
  const project = await realpath(await mkdtemp(resolve(parent, 'project-')));
  await cp(resolve('examples/showcase'), resolve(project, 'docs'), { recursive: true });
  await writeFile(resolve(project, 'bijux.toml'), '[docs]\ntitle = "Bijux UI"\nsource = "docs"\n');
  await mkdir(resolve(project, 'artifacts'));
  return project;
}
