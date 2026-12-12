import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import { buildSite } from '@bijux/ui-core';

let process_: ChildProcessWithoutNullStreams;
let url: string;

test.beforeAll(async () => {
  await mkdir('artifacts/browser/fixtures', { recursive: true });
  const project = await mkdtemp(resolve('artifacts/browser/fixtures/preview-'));
  await mkdir(resolve(project, 'docs'));
  await writeFile(resolve(project, 'bijux.toml'), '[docs]\nbase_path = "/preview/"\n');
  await writeFile(resolve(project, 'docs/index.md'), '# Preview home\n\n[Guide](guide.md)\n');
  await writeFile(resolve(project, 'docs/guide.md'), '# Preview guide\n\n[Home](index.md)\n');
  await buildSite(project, 'artifacts/site');
  process_ = spawn(process.execPath, ['packages/cli/dist/index.js', 'preview', '--project', project, '--site', 'artifacts/site']);
  let errors = '';
  process_.stderr.setEncoding('utf8');
  process_.stderr.on('data', (data: string) => { errors += data; });
  url = await new Promise<string>((done, fail) => {
    const timer = setTimeout(() => fail(new Error('preview did not start')), 15_000);
    let output = '';
    process_.stdout.setEncoding('utf8');
    process_.stdout.on('data', (data: string) => {
      output += data;
      const match = /^Preview (http:\/\/127\.0\.0\.1:\d+\/preview\/)\n/.exec(output);
      if (match?.[1]) { clearTimeout(timer); done(match[1]); }
    });
    process_.once('error', (error) => { clearTimeout(timer); fail(error); });
    process_.once('exit', () => { clearTimeout(timer); fail(new Error(`preview exited: ${errors}`)); });
  });
});

test.afterAll(async () => {
  if (process_ && process_.exitCode === null && process_.signalCode === null) {
    process_.kill('SIGTERM');
    await once(process_, 'exit');
  }
});

test('preview serves navigable pages at the configured subpath', async ({ page }) => {
  await page.goto(url);
  await expect(page).toHaveTitle('Preview home');
  await page.getByRole('link', { name: 'Guide' }).click();
  await expect(page).toHaveURL(/\/preview\/guide\/$/);
  await expect(page.getByRole('heading', { name: 'Preview guide' })).toBeVisible();
});
