import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { renderMarkdown } from '@bijux/ui-core';

test('renders Markdown and escapes raw HTML', () => {
  const result = renderMarkdown('# Hello\n\n<script>alert(1)</script>\n');
  assert.match(result, /<h1>Hello<\/h1>/);
  assert.match(result, /&lt;script&gt;/);
  assert.doesNotMatch(result, /<script>/);
});

test('does not render a javascript link', () => {
  assert.doesNotMatch(renderMarkdown('[unsafe](javascript:alert(1))'), /href="javascript:/i);
});

test('CLI renders an actual document', () => {
  const output = execFileSync(process.execPath, ['packages/cli/dist/index.js', 'render', 'examples/showcase/index.md'], { encoding: 'utf8' });
  assert.match(output, /<h1>Bijux UI<\/h1>/);
});

test('CLI fails on missing arguments and input', () => {
  for (const args of [[], ['render', 'missing.md']]) {
    const result = spawnSync(process.execPath, ['packages/cli/dist/index.js', ...args], { encoding: 'utf8' });
    assert.notEqual(result.status, 0);
    assert.equal(result.stdout, '');
    assert.notEqual(result.stderr, '');
  }
});
