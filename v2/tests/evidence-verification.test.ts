import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, symlink, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { verifyEvidenceArtifact } from '@bijux/ui-core';

const hash = (text: string): string => createHash('sha256').update(text).digest('hex');

test('verifies only explicitly admitted passive artifacts with matching bytes', async () => {
  await mkdir('artifacts/evidence-tests', { recursive: true });
  const root = await mkdtemp(resolve('artifacts/evidence-tests/report-'));
  const data = 'taxon,value\nBetula,0.25\n';
  await writeFile(resolve(root, 'components.csv'), data);
  assert.deepEqual(await verifyEvidenceArtifact(root, 'components.csv', hash(data), ['components.csv']), { path: 'components.csv', sha256: hash(data), bytes: Buffer.byteLength(data) });
  await assert.rejects(verifyEvidenceArtifact(root, 'components.csv', hash('changed'), ['components.csv']), /identity differs/);
  await writeFile(resolve(root, 'components.csv'), 'taxon,value\nBetula,0.50\n');
  await assert.rejects(verifyEvidenceArtifact(root, 'components.csv', hash(data), ['components.csv']), /identity differs/);
  await writeFile(resolve(root, 'components.csv'), data);
  await assert.rejects(verifyEvidenceArtifact(root, 'components.csv', hash(data), []), /not admitted/);
  await assert.rejects(verifyEvidenceArtifact(root, 'missing.csv', hash(data), ['missing.csv']), /unavailable/);
  await writeFile(resolve(root, 'report.html'), '<script>unsafe()</script>');
  await assert.rejects(verifyEvidenceArtifact(root, 'report.html', hash('<script>unsafe()</script>'), ['report.html']), /unsupported evidence artifact type/);
  await assert.rejects(verifyEvidenceArtifact(root, '../outside.csv', hash(data), ['../outside.csv']), /invalid evidence path/);
  await assert.rejects(verifyEvidenceArtifact(root, 'components.csv', 'bad', ['components.csv']), /invalid evidence identity/);
  await writeFile(resolve(root, 'large.json'), Buffer.alloc(10_485_761));
  await assert.rejects(verifyEvidenceArtifact(root, 'large.json', hash(data), ['large.json']), /size limits/);
  await symlink(resolve(root, 'components.csv'), resolve(root, 'linked.csv'));
  await assert.rejects(verifyEvidenceArtifact(root, 'linked.csv', hash(data), ['linked.csv']), /symlink/);
  await symlink(root, resolve(root, 'linked-directory'));
  await assert.rejects(verifyEvidenceArtifact(root, 'linked-directory/components.csv', hash(data), ['linked-directory/components.csv']), /symlink/);
  await assert.rejects(verifyEvidenceArtifact(resolve(root, 'linked-directory'), 'components.csv', hash(data), ['components.csv']), /root must be a real directory/);
});
