import { spawnSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { cpus, freemem, release, totalmem } from 'node:os';
import { resolve } from 'node:path';

const revision = '38f42c94bd0219c828083096673895790546d669';
const root = resolve('artifacts/hosted-legacy-diagnostic');
const source = resolve(root, 'source');
const reference = resolve('artifacts/worktrees/hosted-legacy-reference');
const python = resolve(root, 'python/bin/python');
const output = resolve(root, 'results');
const steps: { name: string; status: number | null; milliseconds: number; error?: string }[] = [];
const freeMemoryBytesBefore = freemem();

// A previous run may contain the only copy of a failure; never replace it.
await mkdir(resolve('artifacts'), { recursive: true });
await mkdir(root);
await mkdir(resolve('artifacts/worktrees'), { recursive: true });
const run = (name: string, program: string, args: string[], timeout: number): void => {
  const start = Date.now();
  const result = spawnSync(program, args, { stdio: 'inherit', timeout, env: process.env });
  const entry = { name, status: result.status, milliseconds: Date.now() - start,
    ...(result.error ? { error: result.error.message } : {}) };
  steps.push(entry);
  if (result.error || result.status !== 0) throw new Error(`${name} failed`);
};
try {
  run('clone-reference', 'git', ['clone', '--filter=blob:none', '--no-checkout', 'https://gitlab.com/bijux-oss/bijux-std.git', source], 600_000);
  run('checkout-reference', 'git', ['-C', source, 'worktree', 'add', '--detach', reference, revision], 180_000);
  run('create-python', 'python3', ['-m', 'venv', resolve(root, 'python')], 120_000);
  run('install-python-lock', python, ['-m', 'pip', 'install', '--cache-dir', resolve(root, 'pip-cache'), '-r', resolve(reference, 'tests/bijux-docs/generated/requirements.lock.txt')], 600_000);
  run('focused-tests', process.execPath, ['tooling/legacy-make-diagnostic.ts', '--reference', reference,
    '--node', process.execPath, '--python', python, '--output', output], 540_000);
} catch (error: unknown) {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
} finally {
  await writeFile(resolve(root, 'setup.json'), `${JSON.stringify({ schema: 1, scope: 'focused-diagnostic', qualification: false,
    revision, platform: process.platform, architecture: process.arch, osRelease: release(), node: process.version,
    cpuCount: cpus().length, totalMemoryBytes: totalmem(), freeMemoryBytesBefore, freeMemoryBytesAfter: freemem(),
    cases: steps.some((step) => step.name === 'focused-tests') ? 'see-case-report-or-job-log' : 'not-run', steps }, null, 2)}\n`, { flag: 'wx' });
}
