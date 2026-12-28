import { createHash, randomUUID } from 'node:crypto';
import { lstat, mkdir, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { resolve, sep } from 'node:path';
import { readSourceFile } from '../io/source-file.js';

const directoryName = '.bijux-ui-build-state';
const attemptPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
type BuildStatus = 'failed' | 'success';

const stateBytes = (target: string, attempt: string, status: BuildStatus): string =>
  JSON.stringify({ schema: 1, target, attempt, status }) + '\n';

export function isReservedOutput(artifacts: string, target: string): boolean {
  const state = resolve(artifacts, directoryName);
  return target === state || target.startsWith(`${state}${sep}`);
}

async function paths(artifacts: string, target: string, initialize = false): Promise<{ state: string; lock: string }> {
  if (target !== resolve(target)) throw new Error('build target must be an absolute canonical path');
  const directory = resolve(artifacts, directoryName);
  if (initialize) await mkdir(directory, { recursive: true });
  const info = await lstat(directory);
  if (!info.isDirectory() || info.isSymbolicLink() || await realpath(directory) !== directory) {
    throw new Error('build state directory must not be a symlink');
  }
  const key = createHash('sha256').update(target).digest('hex');
  return { state: resolve(directory, `${key}.json`), lock: resolve(directory, `${key}.lock`) };
}

async function atomicState(path: string, target: string, attempt: string, status: BuildStatus): Promise<void> {
  const temporary = `${path}.${randomUUID()}.tmp`;
  await writeFile(temporary, stateBytes(target, attempt, status), { flag: 'wx' });
  await rename(temporary, path);
}

export async function beginBuild(artifacts: string, target: string): Promise<{ attempt: string; succeed: () => Promise<void>; release: () => Promise<void> }> {
  const { state, lock } = await paths(artifacts, target, true);
  try { await mkdir(lock); } catch (error: unknown) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw new Error('another build is in progress or requires recovery');
    throw error;
  }
  const attempt = randomUUID();
  // Keep the lock if failure state cannot be recorded, so old output cannot be accepted.
  await atomicState(state, target, attempt, 'failed');
  return { attempt, succeed: () => atomicState(state, target, attempt, 'success'), release: () => rm(lock, { recursive: true }) };
}

export async function successfulBuild(artifacts: string, target: string): Promise<string> {
  const { state, lock } = await paths(artifacts, target);
  try { await lstat(lock); throw new Error('build is in progress or requires recovery'); } catch (error: unknown) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  let value: unknown;
  let body: string;
  try {
    const info = await lstat(state);
    if (!info.isFile() || info.isSymbolicLink() || info.size > 65_536) throw new Error('invalid state file');
    body = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(await readSourceFile(state, info.size));
    value = JSON.parse(body);
  } catch { throw new Error('site is stale or its build state is invalid or unavailable'); }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error('site build state is invalid or unsupported');
  const record = value as Record<string, unknown>;
  if (Object.keys(record).sort().join(',') !== 'attempt,schema,status,target' || record.schema !== 1 || record.target !== target
      || typeof record.attempt !== 'string' || !attemptPattern.test(record.attempt)
      || record.status !== 'success' && record.status !== 'failed'
      || body !== stateBytes(target, record.attempt, record.status)) throw new Error('site build state is invalid or unsupported');
  if (record.status === 'failed') throw new Error('site is stale or its latest build failed');
  return record.attempt;
}
