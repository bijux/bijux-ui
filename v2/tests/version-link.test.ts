import assert from 'node:assert/strict';
import { test } from 'node:test';
import { versionLink } from '@bijux/ui-core';

test('switches to the matching version route and preserves only verified fragments', () => {
  const base = ['/versions/v0.3.9/', '/versions/development/'] as const;
  assert.deepEqual(versionLink(`${base[0]}review/#scope`, ...base, ['review/'], ['review/#scope']), { href: `${base[1]}review/#scope`, matched: true, fragmentPreserved: true });
  assert.deepEqual(versionLink(`${base[0]}review/#removed`, ...base, ['review/']), { href: `${base[1]}review/`, matched: true, fragmentPreserved: false });
  assert.deepEqual(versionLink(`${base[0]}missing/`, ...base, ['', 'review/']), { href: base[1], matched: false, fragmentPreserved: false });
  assert.throws(() => versionLink(`${base[0]}missing/`, ...base, ['review/']), /home is missing/);
});

test('rejects version routes that can escape or address another origin', () => {
  for (const route of ['/versions/v1/../admin/', '/versions/v1/%2e%2e/', '/versions/v1//unsafe/', '/versions/v1/page/?query', '/versions/v1/page/#fragment#other']) {
    assert.throws(() => versionLink(route, '/versions/v1/', '/versions/v2/', ['page/']));
  }
  assert.throws(() => versionLink('/versions/v1/', '/versions/v1/', '//example.invalid/', ['']));
  assert.throws(() => versionLink('/versions/v1/', '/versions/v1/', '/versions/v2/', ['../other/']));
});
