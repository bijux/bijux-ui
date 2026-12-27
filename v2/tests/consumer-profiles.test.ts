import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { buildSite, checkSite } from '@bijux/ui-core';

const profiles = [
  { name: 'hub', page: '# Hub\n\n[Guide](guide.md#route)\n', guide: '# Guide\n\n## Route\n\nPublic orientation.\n', phrase: 'Public orientation' },
  { name: 'library', page: '# Library\n\n[Guide](guide.md#interface)\n', guide: '# Guide\n\n## Interface\n\n```python\nprint("exact")\n```\n\n| Name | Meaning |\n| --- | --- |\n| API | Public |\n', phrase: 'print' },
  { name: 'science', page: '# Science\n\n[Guide](guide.md#evidence)\n', guide: '# Guide\n\n## Evidence\n\nConditional result; uncertainty remains.\n\n[Producer](https://example.invalid/evidence)\n', phrase: 'uncertainty remains' },
] as const;

test('representative consumer profiles retain links and exclude private input at root and nested bases', async () => {
  await mkdir('artifacts/consumer-profile-tests', { recursive: true });
  for (const profile of profiles) for (const base of ['/', '/preview/']) {
    const project = await mkdtemp(resolve('artifacts/consumer-profile-tests/profile-'));
    await mkdir(resolve(project, 'docs/private'), { recursive: true });
    await writeFile(resolve(project, 'docs/index.md'), profile.page);
    await writeFile(resolve(project, 'docs/guide.md'), profile.guide);
    await writeFile(resolve(project, 'docs/private/secret.md'), '# Private\n\nUnique restricted marker.\n');
    await writeFile(resolve(project, 'bijux.toml'), `[docs]\ntitle = "${profile.name}"\nbase_path = "${base}"\n[docs.scope]\nexclude = ["/private/**"]\n`);
    await buildSite(project, 'artifacts/site');
    await checkSite(project, 'artifacts/site');
    const html = await readFile(resolve(project, 'artifacts/site/guide/index.html'), 'utf8');
    assert.ok(html.includes(profile.phrase), `${profile.name} ${base}`);
    const index = await readFile(resolve(project, 'artifacts/site/search-index.json'), 'utf8');
    assert.doesNotMatch(index, /Unique restricted marker|private\/secret/);
    assert.match(index, /guide\/#/);
    await assert.rejects(readFile(resolve(project, 'artifacts/site/private/secret/index.html')), /ENOENT/);
    await writeFile(resolve(project, 'docs/guide.md'), `${profile.guide}\nChanged.\n`);
    await assert.rejects(checkSite(project, 'artifacts/site'), /stale|modified/);
  }
});
