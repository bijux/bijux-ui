import { execFileSync, spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { classifyCandidateTag } from './candidate-tag.ts';
import { assertCandidateEligible } from './admit-candidate.ts';

export async function promote(image: string, commit: string, guard: () => Promise<void>, inspect: (tag: string) => { status: number | null; stdout: string; stderr: string; error?: Error }, create: (tag: string) => void): Promise<string> {
  if (!/^ghcr\.io\/bijux\/bijux-ui@sha256:[a-f0-9]{64}$/.test(image) || !/^[a-f0-9]{40}$/.test(commit)) throw new Error('candidate image digest or source commit is invalid');
  const digest = image.slice(image.indexOf('@') + 1); const tag = `ghcr.io/bijux/bijux-ui:0.0.0-candidate.${commit.slice(0, 12)}`;
  await guard();
  const existing = inspect(tag); if (existing.error) throw existing.error;
  if (classifyCandidateTag(existing.status, existing.stdout, existing.stderr, tag, digest) === 'existing') return `Candidate already exists: ${tag} @ ${digest}`;
  // Inspection may consume time or observe an advanced main: re-admit at the write boundary.
  await guard(); create(tag);
  const promoted = inspect(tag);
  if (promoted.error || promoted.status !== 0) throw new Error('cannot inspect promoted candidate tag');
  const manifest: unknown = JSON.parse(promoted.stdout);
  if (typeof manifest !== 'object' || manifest === null || !('digest' in manifest) || manifest.digest !== digest) throw new Error('candidate tag does not resolve to the tested digest');
  return `Candidate promoted: ${tag} @ ${digest}`;
}

async function main(): Promise<void> {
  const image = process.env.BIJUX_OCI_IMAGE ?? ''; const commit = process.env.BIJUX_EXPECTED_COMMIT ?? '';
  const { admit } = await import(pathToFileURL(resolve('../tooling/advisories/node.ts')).href);
  const guard = async () => {
    if (process.env.GITHUB_REPOSITORY !== 'bijux/bijux-ui' || process.env.GITHUB_REF !== 'refs/heads/main') throw new Error('candidate promotion is restricted to UI main');
    const ref = JSON.parse(execFileSync('gh', ['api', '--hostname', 'github.com', 'repos/bijux/bijux-ui/git/ref/heads/main'], { encoding: 'utf8', timeout: 30_000, maxBuffer: 8 * 1024 * 1024 }));
    const runs = JSON.parse(execFileSync('gh', ['api', '--hostname', 'github.com', `repos/bijux/bijux-ui/actions/workflows/verify.yml/runs?head_sha=${commit}&event=push&per_page=100`], { encoding: 'utf8', timeout: 30_000, maxBuffer: 8 * 1024 * 1024 }));
    assertCandidateEligible(commit, ref?.object?.sha, runs);
    await admit(resolve(process.env.BIJUX_NODE_ADVISORY_RECEIPT ?? '../artifacts/v2/node-advisories/receipt.json'), process.env.BIJUX_NODE_ADVISORY_SHA256 ?? '', commit, process.env.BIJUX_EXPECTED_IMAGE_ID ?? '');
  };
  const result = await promote(image, commit, guard,
    tag => spawnSync('docker', ['buildx', 'imagetools', 'inspect', tag, '--format', '{{json .Manifest}}'], { encoding: 'utf8', timeout: 30_000, maxBuffer: 1024 * 1024 }),
    tag => execFileSync('docker', ['buildx', 'imagetools', 'create', '--prefer-index=false', '--tag', tag, image], { stdio: 'inherit', timeout: 180_000 }));
  process.stdout.write(result + '\n');
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main().catch(error => { process.stderr.write(`${error.message}\n`); process.exitCode = 1; });
