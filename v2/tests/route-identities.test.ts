import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { buildSite, checkSite, inspectProject, planSite, versionLink } from '@bijux/ui-core';

async function fixture(): Promise<string> {
  const parent = resolve('artifacts/route-identities');
  await mkdir(parent, { recursive: true });
  const project = await mkdtemp(resolve(parent, 'consumer-'));
  await mkdir(resolve(project, 'docs'));
  await writeFile(resolve(project, 'docs/index.md'), '# Home\n\n## Ålder evidence\n\n## 中文标题\n\n## Ålder evidence\n');
  return project;
}

test('navigation, redirects, search and version links use the same rendered Unicode heading identities', async () => {
  const project = await fixture();
  await writeFile(resolve(project, 'bijux.toml'), '[docs]\nbase_path="/preview/"\n'
    + 'navigation = [{label="Ålder",page="index.md#%C3%A5lder-evidence"},{label="重复",page="index.md#ålder-evidence-1"}]\n'
    + 'redirects = [{from="old.md",to="index.md#%E4%B8%AD%E6%96%87%E6%A0%87%E9%A2%98"}]\n');
  const plan = await planSite(project);
  assert.deepEqual(plan.pages[0]?.headings.map((item) => item.id), ['home', 'ålder-evidence', '中文标题', 'ålder-evidence-1']);
  await buildSite(project, 'artifacts/site');
  await checkSite(project, 'artifacts/site');
  const html = await readFile(resolve(project, 'artifacts/site/index.html'), 'utf8');
  assert.match(html, /href="\.\/#%C3%A5lder-evidence"/);
  assert.match(html, /href="\.\/#%C3%A5lder-evidence-1"/);
  const redirect = await readFile(resolve(project, 'artifacts/site/old/index.html'), 'utf8');
  assert.match(redirect, /href="\.\.\/#%E4%B8%AD%E6%96%87%E6%A0%87%E9%A2%98"/);
  const entries = JSON.parse(await readFile(resolve(project, 'artifacts/site/search-index.json'), 'utf8')) as { href: string }[];
  const anchors = plan.pages[0]!.headings.map((heading) => `#${heading.id}`);
  for (const fragment of ['ålder-evidence', '中文标题', 'ålder-evidence-1']) {
    const encoded = encodeURIComponent(fragment);
    assert.ok(entries.some((entry) => entry.href === `./#${encoded}`));
    assert.deepEqual(versionLink(`/old/#${encoded}`, '/old/', '/new/', [''], anchors),
      { href: `/new/#${encoded}`, matched: true, fragmentPreserved: true });
    assert.deepEqual(versionLink(`/old/#${fragment}`, '/old/', '/new/', [''], anchors.map((item) => encodeURI(item))),
      { href: `/new/#${encoded}`, matched: true, fragmentPreserved: true });
  }
  assert.deepEqual(versionLink('/old/#removed', '/old/', '/new/', [''], anchors),
    { href: '/new/', matched: true, fragmentPreserved: false });
});

test('heading destinations refuse malformed encoding and unsafe or missing identities', async () => {
  const project = await fixture();
  for (const fragment of ['%', '%E0%A4%A', '%252F', '%2F', '%5C', '%00', '%20', 'other#anchor', '']) {
    assert.throws(() => versionLink(`/old/#${fragment}`, '/old/', '/new/', [''], ['#home']), /invalid/);
    for (const field of ['navigation', 'redirects']) {
      const value = field === 'navigation' ? [{ label: 'Target', page: `index.md#${fragment}` }] : [{ from: 'old.md', to: `index.md#${fragment}` }];
      await writeFile(resolve(project, 'bijux.toml'), `[docs]\n${field} = ${JSON.stringify(value).replaceAll(':', '=')}\n`);
      await assert.rejects(planSite(project));
    }
  }
  for (const field of ['navigation', 'redirects']) {
    const value = field === 'navigation' ? '[{label="Missing",page="index.md#不存在"}]' : '[{from="old.md",to="index.md#不存在"}]';
    await writeFile(resolve(project, 'bijux.toml'), `[docs]\n${field} = ${value}\n`);
    await assert.rejects(planSite(project), /heading is missing/);
  }
});

test('directory references require the same index document as the rendered destination', async () => {
  const project = await fixture();
  await writeFile(resolve(project, 'docs/index.md'), '# Home\n\n[Guide](guide/)\n');
  await writeFile(resolve(project, 'docs/guide.md'), '# Flat guide\n');
  const missing = (await inspectProject(project)).references[0];
  assert.equal(missing?.target, 'guide/index.md');
  assert.equal(missing?.status, 'missing');
  await assert.rejects(buildSite(project, 'artifacts/site'), /missing or unsupported local page/);
  await mkdir(resolve(project, 'docs/guide'));
  await writeFile(resolve(project, 'docs/guide/index.md'), '# Guide\n');
  await assert.rejects(planSite(project), /duplicate documentation route/);
  await rm(resolve(project, 'docs/guide.md'));
  assert.equal((await inspectProject(project)).references[0]?.status, 'present');
  await buildSite(project, 'artifacts/site');
  await checkSite(project, 'artifacts/site');
  assert.match(await readFile(resolve(project, 'artifacts/site/index.html'), 'utf8'), /href="guide\/"/);
});

test('inspection and building share document path admission without publishing hidden inputs', async () => {
  for (const [path, status] of [['guide.md', 'candidate'], ['Guide.md', 'candidate'], ['nested/guide.md', 'candidate'],
    ['.hidden.md', 'hidden'], ['nested/.hidden.md', 'hidden'], ['guide.part.md', 'unsupported-path'],
    ['nested.part/guide.md', 'unsupported-path'], ['guide.MD', 'unsupported-path']] as const) {
    const project = await fixture();
    await mkdir(resolve(project, 'docs', path, '..'), { recursive: true });
    await writeFile(resolve(project, 'docs', path), '# Guide\n');
    const route = (await inspectProject(project)).graph.routes.find((item) => item.source === path);
    assert.equal(route?.status, status, path);
    if (status === 'unsupported-path') await assert.rejects(planSite(project), /unsupported documentation/);
    else {
      const plan = await planSite(project);
      assert.equal(plan.pages.some((page) => page.source === path), status === 'candidate', path);
    }
  }
});
