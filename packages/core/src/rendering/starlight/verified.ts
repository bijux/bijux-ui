import { createHash } from 'node:crypto';
import { lstat, mkdir, mkdtemp, readFile, readdir, realpath, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { beginBuild, isReservedOutput, successfulBuild } from '../../verification/build-state.js';
import { rendererIdentity } from '../../verification/renderer-identity.js';
import { buildStarlight, countMermaidDiagrams, validateStarlightInput } from './build.js';

type Input = Parameters<typeof buildStarlight>[0];
const digest = (value: string | Uint8Array): string => createHash('sha256').update(value).digest('hex');
const inside = (root: string, child: string): boolean => {
  const path = relative(root, child);
  return path !== '' && !isAbsolute(path) && path !== '..' && !path.startsWith(`..${sep}`);
};

async function paths(project: string, output: string): Promise<{ artifacts: string; target: string; work: string }> {
  const root = await realpath(project);
  const artifacts = resolve(root, 'artifacts');
  await mkdir(artifacts, { recursive: true });
  if (await realpath(artifacts) !== artifacts) throw new Error('artifacts must not be a symlink');
  const work = resolve(artifacts, 'starlight-builds');
  await mkdir(work, { recursive: true });
  if (await realpath(work) !== work) throw new Error('Starlight work directory must not be a symlink');
  const target = resolve(root, output);
  const parent = await realpath(dirname(target));
  if (!inside(artifacts, target) || target === work || inside(work, target) || isReservedOutput(artifacts, target)
      || parent !== dirname(target) || (parent !== artifacts && !inside(artifacts, parent))) throw new Error('output must be inside the project artifacts directory');
  return { artifacts, target, work };
}

function inputIdentity(input: Input): string {
  return digest(JSON.stringify({ title: input.title, basePath: input.basePath, logo: input.logo ?? null,
    identity: input.identity ?? {}, legacySources: input.legacySources ?? [], navigation: input.navigation ?? [], redirects: input.redirects ?? [], scope: input.scope ?? { exclude: [] }, preview: input.preview ?? null,
    documents: input.documents.map(({ path, output, content }) => ({ path, output, sha256: digest(content) })),
    images: input.images.map(({ path, content }) => ({ path, sha256: digest(content) })) }));
}

async function inventory(root: string, prefix = ''): Promise<{ path: string; sha256: string }[]> {
  const result: { path: string; sha256: string }[] = [];
  for (const entry of (await readdir(resolve(root, prefix), { withFileTypes: true })).sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0)) {
    const path = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isSymbolicLink()) throw new Error(`site contains symlink: ${path}`);
    if (entry.isDirectory()) result.push(...await inventory(root, path));
    else if (entry.isFile() && path !== 'build.json') result.push({ path, sha256: digest(await readFile(resolve(root, path))) });
    else if (!entry.isFile()) throw new Error(`site contains unsupported entry: ${path}`);
  }
  return result;
}

async function receipt(input: Input, output: string): Promise<string> {
  return `${JSON.stringify({ schema: 1, renderer: await rendererIdentity(), input: inputIdentity(input), files: await inventory(output) })}\n`;
}

/** Build a fresh adapter site with the existing failed-attempt and lock discipline. */
export async function buildVerifiedStarlight(source: Input | (() => Promise<Input>), project: string, output: string): Promise<void> {
  const { artifacts, target, work } = await paths(project, output);
  const build = await beginBuild(artifacts, target);
  try {
    try { await lstat(target); throw new Error('output already exists'); } catch (error: unknown) {
      if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error;
    }
    const input = typeof source === 'function' ? await source() : source;
    validateStarlightInput(input);
    const before = inputIdentity(input);
    if (!input.preview && countMermaidDiagrams(input)) throw new Error('full build cannot admit unqualified Mermaid rendering');
    const staging = await mkdtemp(resolve(work, 'build-'));
    await buildStarlight(input, staging, target);
    const current = typeof source === 'function' ? await source() : input;
    if (before !== inputIdentity(input) || before !== inputIdentity(current)) throw new Error('inputs changed during build');
    await writeFile(resolve(target, 'build.json'), await receipt(input, target), { flag: 'wx' });
    await build.succeed();
  } finally { await build.release(); }
}

/** Rebuild in isolation and compare all output bytes and the source-bound receipt. */
export async function checkVerifiedStarlight(source: Input | (() => Promise<Input>), project: string, output: string): Promise<void> {
  const { artifacts, target, work } = await paths(project, output);
  const attempt = await successfulBuild(artifacts, target);
  if (!(await lstat(target)).isDirectory() || await realpath(target) !== target) throw new Error('site must be a real directory');
  const input = typeof source === 'function' ? await source() : source;
  validateStarlightInput(input);
  const before = inputIdentity(input);
  if (!input.preview && countMermaidDiagrams(input)) throw new Error('full build cannot admit unqualified Mermaid rendering');
  const fresh = await mkdtemp(resolve(work, 'check-'));
  const candidate = resolve(fresh, 'site');
  await buildStarlight(input, resolve(fresh, 'stage'), candidate);
  const current = typeof source === 'function' ? await source() : input;
  if (before !== inputIdentity(input) || before !== inputIdentity(current)) throw new Error('inputs changed during verification');
  const expected = await receipt(input, candidate);
  if (await readFile(resolve(target, 'build.json'), 'utf8') !== expected || await receipt(input, target) !== expected) throw new Error('site is stale or modified');
  if (await successfulBuild(artifacts, target) !== attempt) throw new Error('site is stale or its build changed during verification');
}
