import { spawnSync } from 'node:child_process';
import { readdir, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';

const source = resolve('tests');
const output = resolve('artifacts/build/tests');
async function discover(directory: string, prefix = ''): Promise<string[]> {
  const files: string[] = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(prefix, entry.name);
    if (entry.isSymbolicLink()) throw new Error(`symlink in test sources: ${path}`);
    if (entry.isDirectory()) files.push(...await discover(join(directory, entry.name), path));
    else if (entry.isFile() && entry.name.endsWith('.test.ts')) files.push(path.slice(0, -3) + '.js');
  }
  return files.sort();
}
const files = await discover(source);
if (!files.length) throw new Error('no test sources discovered');
for (const file of files) {
  try {
    if (!(await stat(resolve(output, file))).isFile()) throw new Error('not a file');
  } catch {
    throw new Error(`compiled test is missing: ${file}; run the build first`);
  }
}
const result = spawnSync(process.execPath, ['--preserve-symlinks', '--preserve-symlinks-main', '--test', ...files.map((file) => resolve(output, file))], { stdio: 'inherit' });
if (result.error) throw result.error;
if (result.signal) throw new Error(`test process stopped by ${result.signal}`);
process.exitCode = result.status ?? 1;
