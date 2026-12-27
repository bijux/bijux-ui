import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdir, readFile, realpath, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { parseArgs } from 'node:util';
import { release } from 'node:os';
import { runIsolated } from './isolated-process.ts';

const revision = '38f42c94bd0219c828083096673895790546d669';
const testClass = 'test_interactive_report_make.InteractiveReportMakeOwnershipTests';
const cases = [
  'test_actual_make_selected_and_reference_artifacts_reconstruct_docs',
  'test_actual_make_selected_and_reference_artifacts_reconstruct_docs_check',
];
const sha256 = (data: string | Uint8Array): string => createHash('sha256').update(data).digest('hex');
const inside = (parent: string, child: string): boolean => {
  const path = relative(parent, child);
  return Boolean(path) && !isAbsolute(path) && path !== '..' && !path.startsWith(`..${sep}`);
};
const command = (program: string, args: string[], cwd: string): string => {
  const result = spawnSync(program, args, { cwd, encoding: 'utf8', timeout: 15_000, maxBuffer: 8_388_608 });
  if (result.error || result.status !== 0) throw new Error(`preflight failed: ${program} ${args.join(' ')}: ${result.error?.message ?? result.stderr}`);
  return result.stdout.trim();
};

interface CaseResult { name: string; status: string; exit: number | null; signal: string | null; milliseconds: number | null; sha256: string | null; processSha256: string | null }

async function runCase(python: string, name: string, reference: string, output: string, nodeDirectory: string): Promise<CaseResult> {
  const result = await runIsolated(python, ['-m', 'unittest', '-v', `${testClass}.${name}`], reference,
    { ...process.env, PATH: `${nodeDirectory}:${process.env.PATH ?? ''}`,
      PYTHONPATH: resolve(reference, 'tests/bijux-docs/generated'), PYTHONDONTWRITEBYTECODE: '1',
      BIJUX_INTERACTIVE_TEST_ARTIFACTS_ROOT: resolve(output, 'evidence') }, 220_000);
  await writeFile(resolve(output, `${name}.log`), result.log, { flag: 'wx' });
  const samples = `${JSON.stringify(result.samples, null, 2)}\n`;
  await writeFile(resolve(output, `${name}.processes.json`), samples, { flag: 'wx' });
  return { name, status: result.status, exit: result.exit, signal: result.signal, milliseconds: result.milliseconds, sha256: sha256(result.log), processSha256: sha256(samples) };
}

const { values } = parseArgs({ options: { reference: { type: 'string' }, node: { type: 'string' }, python: { type: 'string' }, output: { type: 'string' } }, strict: true });
if (!values.reference || !values.node || !values.python || !values.output) throw new Error('Usage: node tooling/legacy-make-diagnostic.ts --reference <isolated-worktree> --node <node-24.21.0> --python <python-3.13> --output <new-artifact-directory>');
if (!['darwin', 'linux'].includes(process.platform)) throw new Error('diagnostic requires a Unix process group');
const root = await realpath(resolve(import.meta.dirname, '..'));
const artifacts = await realpath(resolve(root, 'artifacts'));
const worktrees = await realpath(resolve(artifacts, 'worktrees'));
const reference = await realpath(values.reference);
const requestedOutput = resolve(values.output);
const outputParent = await realpath(dirname(requestedOutput));
const output = resolve(outputParent, basename(requestedOutput));
if (!inside(worktrees, reference) || !inside(artifacts, output) || inside(reference, output)) throw new Error('reference and output must be separate locations under artifacts');
await mkdir(output);
const results: CaseResult[] = [];
const base = { schema: 1, revision, scope: 'focused-diagnostic', qualification: false, platform: process.platform,
  architecture: process.arch, osRelease: release(), controllerNode: process.version };
try {
  if (command('git', ['rev-parse', 'HEAD'], reference) !== revision || command('git', ['status', '--porcelain', '--untracked-files=all', '--ignored=matching'], reference)) throw new Error('reference must be a clean, fresh checkout of the pinned revision');
  const node = await realpath(values.node);
  const python = resolve(values.python);
  const pythonTarget = await realpath(python);
  if (basename(values.node) !== 'node' || !(await stat(node)).isFile() || command(node, ['--version'], reference) !== 'v24.21.0') throw new Error('diagnostic requires Node 24.21.0');
  const pythonVersion = command(python, ['--version'], reference);
  if (!(await stat(python)).isFile() || !/^Python 3\.13\.\d+$/.test(pythonVersion)) throw new Error('diagnostic requires Python 3.13');
  const lock = await readFile(resolve(reference, 'tests/bijux-docs/generated/requirements.lock.txt'), 'utf8');
  const locked = lock.trim().split(/\r?\n/).map((line) => line.toLowerCase().replaceAll('_', '-')).sort();
  const installed = command(python, ['-m', 'pip', 'freeze'], reference).split(/\r?\n/).map((line) => line.toLowerCase().replaceAll('_', '-')).sort();
  if (JSON.stringify(locked) !== JSON.stringify(installed)) throw new Error('Python environment does not match the reference lock');
  for (const name of cases) {
    process.stderr.write(`Running ${name}\n`);
    results.push(await runCase(python, name, reference, output, dirname(resolve(values.node))));
    if (results.at(-1)?.status === 'interrupted') break;
  }
  for (const name of cases.slice(results.length)) results.push({ name, status: 'not-run', exit: null, signal: null, milliseconds: null, sha256: null, processSha256: null });
  const sourceRevisionAfter = command('git', ['rev-parse', 'HEAD'], reference);
  const clean = sourceRevisionAfter === revision && command('git', ['status', '--porcelain', '--untracked-files=all'], reference) === '';
  const installedAfter = command(python, ['-m', 'pip', 'freeze'], reference).split(/\r?\n/).map((line) => line.toLowerCase().replaceAll('_', '-')).sort();
  const toolchainUnchanged = await realpath(values.node) === node && await realpath(python) === pythonTarget
    && command(node, ['--version'], reference) === 'v24.21.0'
    && command(python, ['--version'], reference) === pythonVersion && JSON.stringify(installedAfter) === JSON.stringify(locked);
  const passed = clean && toolchainUnchanged && results.every((result) => result.status === 'passed');
  const report = { ...base, status: passed ? 'completed' : 'failed', node: command(node, ['--version'], reference), python: pythonVersion,
    lockSha256: sha256(lock), sourceRevisionAfter, sourceCleanAfter: clean, toolchainUnchanged, results };
  await writeFile(resolve(output, 'report.json'), `${JSON.stringify(report, null, 2)}\n`, { flag: 'wx' });
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  if (!passed) process.exitCode = 1;
} catch (error: unknown) {
  const reason = error instanceof Error ? error.message : String(error);
  for (const name of cases.slice(results.length)) results.push({ name, status: 'not-run', exit: null, signal: null, milliseconds: null, sha256: null, processSha256: null });
  const report = { ...base, status: 'blocked', reason, results };
  await writeFile(resolve(output, 'report.json'), `${JSON.stringify(report, null, 2)}\n`, { flag: 'wx' });
  process.stderr.write(`${reason}\n`);
  process.exitCode = 1;
}
