import { createHash, randomUUID } from 'node:crypto';
import { lstat, mkdir, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { resolve, sep } from 'node:path';

const directoryName = '.bijux-ui-build-state';

export function isReservedOutput(artifacts: string, target: string): boolean {
  const state = resolve(artifacts, directoryName);
  return target === state || target.startsWith(`${state}${sep}`);
}

async function paths(artifacts: string, target: string): Promise<{ state: string; lock: string }> {
  const directory = resolve(artifacts, directoryName);
  await mkdir(directory, { recursive: true });
  if ((await lstat(directory)).isSymbolicLink() || await realpath(directory) !== directory) {
    throw new Error('build state directory must not be a symlink');
  }
  const key = createHash('sha256').update(target).digest('hex');
  return { state: resolve(directory, `${key}.json`), lock: resolve(directory, `${key}.lock`) };
}

async function atomicState(path: string, attempt: string, status: 'failed' | 'success'): Promise<void> {
  const temporary = `${path}.${randomUUID()}.tmp`;
  await writeFile(temporary, JSON.stringify({ attempt, status }) + '\n', { flag: 'wx' });
  await rename(temporary, path);
}

export async function beginBuild(artifacts: string, target: string): Promise<{ attempt: string; succeed: () => Promise<void>; release: () => Promise<void> }> {
  const { state, lock } = await paths(artifacts, target);
  try { await mkdir(lock); } catch (error: unknown) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw new Error('another build is in progress or requires recovery');
    throw error;
  }
  const attempt = randomUUID();
  // Keep the lock if failure state cannot be recorded, so old output cannot be accepted.
  await atomicState(state, attempt, 'failed');
  return { attempt, succeed: () => atomicState(state, attempt, 'success'), release: () => rm(lock, { recursive: true }) };
}

export async function successfulBuild(artifacts: string, target: string): Promise<string> {
  const { state, lock } = await paths(artifacts, target);
  try { await lstat(lock); throw new Error('build is in progress or requires recovery'); } catch (error: unknown) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  let value: unknown;
  try { value = JSON.parse(await readFile(state, 'utf8')); } catch { throw new Error('site is stale or has no successful build'); }
  if (typeof value !== 'object' || value === null || !('status' in value) || value.status !== 'success'
    || !('attempt' in value) || typeof value.attempt !== 'string' || !/^[0-9a-f-]{36}$/.test(value.attempt)) {
    throw new Error('site is stale or its latest build failed');
  }
  return value.attempt;
}
