/** Bind generated-test ownership to actual browser receipts and the checked-out v1 source. */
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { lstatSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { requireEvidence } from './required.ts';

export function generatedEvidence(receipt: any, manifest: any, localFiles: Record<string, string>): void {
  requireEvidence(manifest?.schema === 1 && manifest.modules && typeof manifest.modules === 'object', 'generated ownership is unavailable');
  const expected: string[] = [];
  for (const item of Object.values(manifest.modules) as any[]) {
    requireEvidence(item?.owner === 'ui' && item.status === 'active' && Array.isArray(item.ids)
      && item.ids.length > 0 && item.ids.every((id: unknown) => typeof id === 'string' && id.length > 0), 'generated ownership is incomplete');
    expected.push(...item.ids);
  }
  requireEvidence(expected.length > 0 && new Set(expected).size === expected.length, 'generated ownership IDs overlap');
  const source = receipt?.source_identity?.files;
  requireEvidence(source && typeof source === 'object', 'browser source inventory is unavailable');
  const observedPaths = Object.keys(source).filter(path => path.startsWith('v1/')).sort();
  const localPaths = Object.keys(localFiles).sort();
  requireEvidence(JSON.stringify(observedPaths) === JSON.stringify(localPaths)
    && localPaths.every(path => source[path] === localFiles[path]), 'browser v1 source differs from the admitted head');
  const groups = receipt?.renderer_controls?.groups;
  const commands = receipt?.publication_commands?.cases;
  requireEvidence(groups && typeof groups === 'object' && Array.isArray(commands), 'generated browser receipts are unavailable');
  const node = groups.renderer?.node_cases;
  requireEvidence(Array.isArray(node) && node.length > 0 && groups.renderer.node_executed === node.length
    && node.every((item: any) => item?.status === 'passed' && Array.isArray(item.id))
    && new Set(node.map((item: any) => JSON.stringify(item.id))).size === node.length,
  'browser Node execution is missing, duplicated or failed');
  const cases: any[] = [...commands];
  for (const group of Object.values(groups) as any[]) {
    requireEvidence(Array.isArray(group?.python_cases), 'renderer case evidence is unavailable');
    cases.push(...group.python_cases);
  }
  for (const id of expected) {
    const matches = cases.filter(item => item?.id === id);
    requireEvidence(matches.length === 1 && matches[0].status === 'passed'
      && Array.isArray(matches[0].errors) && matches[0].errors.length === 0,
    'generated case is missing, duplicated or failed: ' + id);
  }
}

export function verifyGeneratedEvidence(receipt: any, root: string): void {
  const manifest = JSON.parse(readFileSync(resolve(root, 'v1/tests/bijux-docs/generated/ownership.json'), 'utf8'));
  const paths = execFileSync('git', ['-C', root, 'ls-files', '-z', '--', 'v1'], { encoding: 'utf8' }).split('\0').filter(Boolean);
  requireEvidence(paths.length > 0 && new Set(paths).size === paths.length, 'checked-out v1 inventory is unavailable');
  const files: Record<string, string> = {};
  for (const path of paths) {
    const file = resolve(root, path);
    requireEvidence(path.startsWith('v1/') && lstatSync(file).isFile(), 'checked-out v1 input is not a regular file');
    files[path] = createHash('sha256').update(readFileSync(file)).digest('hex');
  }
  generatedEvidence(receipt, manifest, files);
}
