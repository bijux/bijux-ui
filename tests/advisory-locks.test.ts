import assert from 'node:assert/strict';
import test from 'node:test';
import { auditResult } from '../tooling/advisories/locks.ts';
const clear = { auditReportVersion: 2, vulnerabilities: {}, metadata: { dependencies: { total: 1 }, vulnerabilities: { info: 0, low: 0, moderate: 0, high: 0, critical: 0, total: 0 } } };
test('complete npm audit binds matching totals and process exit', () => {
  assert.equal(auditResult(clear, 0).disposition, 'eligible');
  const held = structuredClone(clear); held.metadata.vulnerabilities.high = 1; held.metadata.vulnerabilities.total = 1;
  assert.equal(auditResult(held, 1).disposition, 'held');
  for (const [value, status] of [[clear, 1], [held, 0], [{}, 0], [{ ...clear, error: {} }, 0], [clear, null], [clear, 2]] as const) assert.throws(() => auditResult(value, status));
});
