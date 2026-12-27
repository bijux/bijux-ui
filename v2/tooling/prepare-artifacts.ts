import { lstat, mkdir, readlink, symlink } from 'node:fs/promises';
import { resolve } from 'node:path';

const target = '../artifacts/v2';
await mkdir(resolve('../artifacts'), { recursive: true });
if (!(await lstat(resolve('../artifacts'))).isDirectory()) {
  throw new Error('repository artifacts must be a physical directory');
}
await mkdir(resolve(target), { recursive: true });
if (!(await lstat(resolve(target))).isDirectory()) {
  throw new Error('v2 artifacts must be a physical directory');
}
try {
  await symlink(target, 'artifacts');
} catch (error: unknown) {
  if (!(error instanceof Error) || !('code' in error) || error.code !== 'EEXIST'
      || await readlink('artifacts').catch(() => '') !== target) {
    throw new Error('preserve the existing v2 artifacts path and select the repository artifact directory', { cause: error });
  }
}
