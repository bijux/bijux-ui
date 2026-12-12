import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sourceViolation } from '../tooling/source-policy.js';

const bytes = (value: string): Uint8Array => new TextEncoder().encode(value);

test('rejects first-party executable source in other languages, including hidden paths', () => {
  for (const path of ['scripts/legacy.py', '.github/hidden.js', 'test.cjs', 'run.sh', 'view.vue']) {
    assert.ok(sourceViolation(path, bytes('content')), path);
  }
});

test('rejects disguised shebangs and accepts TypeScript and native styles', () => {
  assert.ok(sourceViolation('tooling/runner', bytes('#!/bin/sh\necho hello\n')));
  assert.equal(sourceViolation('tooling/runner.ts', bytes('#!/usr/bin/env node\n')), undefined);
  assert.equal(sourceViolation('styles/theme.css', bytes('body { color: black; }')), undefined);
  assert.equal(sourceViolation('assets/logo.svg', bytes('<svg/>')), undefined);
});
