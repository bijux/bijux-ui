/** Reconcile engine ownership from complete Git objects, never PR labels. */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile, appendFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { pathToFileURL } from 'node:url';

export const workloads = {
  node: ['install', 'build', 'source', 'unit', 'packages', 'browser-install', 'browser', 'oci', 'audit'],
  integration: ['install', 'build', 'source', 'unit', 'packages'],
  mkdocs: ['audit-reader', 'audit-diagrams', 'install', 'reader', 'python-restored-install', 'python-generated', 'diagram-dependencies', 'python-source', 'developer-clean-checkout', 'catalogue-source', 'native-installer', 'image'],
};

export function ownership(paths: string[], full = false): { node: boolean; mkdocs: boolean; reason: string } {
  if (full) return { node: true, mkdocs: true, reason: 'explicit full execution' };
  let node = false; let mkdocs = false;
  for (const path of paths) {
    if (path === 'CHANGELOG.md') continue;
    if (/^v1\/[A-Za-z0-9_./@-]+$/.test(path)) mkdocs = true;
    else if (/^v2\/[A-Za-z0-9_./@-]+$/.test(path)) node = true;
    else return { node: true, mkdocs: true, reason: 'shared or unknown input' };
  }
  return { node, mkdocs, reason: 'complete diff owned by independent engine roots' };
}

export function collect(root: string, base: string, head: string, full = false, checkout = head) {
  const environment = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')));
  const git = (...args: string[]): Buffer => execFileSync('git', ['-c', 'core.fsmonitor=false', '-C', root, ...args], { env: { ...environment, GIT_OPTIONAL_LOCKS: '0', GIT_NO_REPLACE_OBJECTS: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
  if (!/^[a-f0-9]{40}$/.test(head) || !/^[a-f0-9]{40}$/.test(checkout) || git('rev-parse', 'HEAD').toString().trim() !== checkout) throw new Error('current source identity is unavailable');
  if (checkout !== head && git('show', '-s', '--format=%P', checkout).toString().trim() !== `${base} ${head}`) throw new Error('integration checkout has different merge parents');
  if (git('status', '--porcelain', '--untracked-files=all').length) throw new Error('verification source worktree is not clean');
  let paths: string[] = []; let unavailable = false;
  try {
    if (!/^[a-f0-9]{40}$/.test(base) || /^0+$/.test(base)) throw new Error('missing baseline');
    git('cat-file', '-e', `${base}^{commit}`);
    paths = new TextDecoder('utf-8', { fatal: true }).decode(git('diff', '--name-only', '--no-renames', '-z', base, head)).split('\0').filter(Boolean).sort();
  } catch { unavailable = true; }
  const selected = ownership(paths, full || unavailable);
  const value = { schema: 1, base, head, checkout, paths, ...selected, reason: unavailable ? 'baseline unavailable; complete execution required' : selected.reason };
  return { ...value, sha256: createHash('sha256').update(JSON.stringify(value)).digest('hex') };
}

export function outcomes(plan: { node: boolean; mkdocs: boolean }, line: keyof typeof workloads, steps: Record<string, { outcome?: string }>) {
  const execute = line === 'mkdocs' ? plan.mkdocs : plan.node;
  for (const name of workloads[line]) {
    if (steps[name]?.outcome !== (execute ? 'success' : 'skipped')) throw new Error(`required ${line} outcome differs: ${name}`);
  }
}

async function main() {
  const [command, destination, line] = process.argv.slice(2);
  if (!destination || !['plan', 'verify'].includes(command ?? '')) throw new Error('usage: verification-plan.ts plan|verify artifact-path [node|integration|mkdocs]');
  const force = process.env.BIJUX_UI_FORCE_FULL ?? 'false';
  if (!['true', 'false'].includes(force)) throw new Error('full execution choice must be true or false');
  const expected = collect(process.cwd(), process.env.BIJUX_UI_BASE_SHA ?? '', process.env.BIJUX_UI_HEAD_SHA ?? '', force === 'true', process.env.BIJUX_UI_CHECKOUT_SHA || process.env.BIJUX_UI_HEAD_SHA || '');
  if (command === 'plan') {
    await mkdir(dirname(destination), { recursive: true }); await writeFile(destination, JSON.stringify(expected, null, 2) + '\n');
    if (process.env.GITHUB_OUTPUT) await appendFile(process.env.GITHUB_OUTPUT, `node=${expected.node}\nmkdocs=${expected.mkdocs}\n`);
  } else {
    const observed: unknown = JSON.parse(await readFile(destination, 'utf8'));
    if (!isDeepStrictEqual(observed, expected)) throw new Error('verification plan differs from independently recomputed source');
    if (!line || !(line in workloads)) throw new Error('unknown verification owner');
    outcomes(expected, line as keyof typeof workloads, JSON.parse(process.env.BIJUX_UI_STEPS ?? '{}'));
  }
  process.stdout.write(JSON.stringify(expected) + '\n');
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) await main();
