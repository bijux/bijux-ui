import { execFileSync } from 'node:child_process';
import { inspectProject } from '../packages/core/dist/index.js';

const [project, expected, source] = process.argv.slice(2);
if (!project || !expected || !/^[0-9a-f]{40}$/.test(expected) || !source || process.argv.length !== 5) {
  throw new Error('Usage: node tooling/inspect-corpus.ts <checkout> <full-commit-sha> <source>');
}
const checkout: string = project;

function assertCheckout(): void {
  const git = (args: string[]): string => execFileSync('git', ['-C', checkout, ...args], { encoding: 'utf8' }).trim();
  if (git(['rev-parse', 'HEAD']) !== expected) throw new Error('corpus commit does not match the requested revision');
  if (git(['status', '--porcelain', '--untracked-files=all'])) throw new Error('corpus checkout has tracked or untracked changes');
}

assertCheckout();
const inspection = await inspectProject(checkout, source);
assertCheckout();
process.stdout.write(`${JSON.stringify({ revision: expected, inspection }, null, 2)}\n`);
process.stderr.write(`Inspected ${inspection.inputs.length} inputs; ${inspection.diagnostics.length} diagnostics. No site was built.\n`);
if (inspection.diagnostics.length) process.exitCode = 1;
