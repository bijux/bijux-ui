import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';

test('recovery rejects missing or malformed identities before accessing the registry', () => {
  for (const input of [
    { BIJUX_RECOVERY_IMAGE: '', BIJUX_RECOVERY_COMMIT: '', BIJUX_RECOVERY_RUN_ID: '', BIJUX_RECOVERY_RUN_ATTEMPT: '' },
    { BIJUX_RECOVERY_IMAGE: 'ghcr.io/bijux/bijux-ui:latest', BIJUX_RECOVERY_COMMIT: 'a'.repeat(40),
      BIJUX_RECOVERY_RUN_ID: '1', BIJUX_RECOVERY_RUN_ATTEMPT: '1' },
    { BIJUX_RECOVERY_IMAGE: `ghcr.io/bijux/bijux-ui@sha256:${'a'.repeat(64)}`, BIJUX_RECOVERY_COMMIT: 'a'.repeat(40),
      BIJUX_RECOVERY_RUN_ID: '1\n2', BIJUX_RECOVERY_RUN_ATTEMPT: '1' },
  ]) {
    const result = spawnSync(process.execPath, ['tooling/verify-recovery.ts'],
      { encoding: 'utf8', env: { ...process.env, ...input } });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /recovery image, source or workflow attempt is invalid/);
  }
});
