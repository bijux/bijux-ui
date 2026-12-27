import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import { buildSite } from '@bijux/ui-core';

for (const base of ['/', '/preview/']) {
  test(`verified navigation makes no unintended requests at ${base}`, async ({ page }) => {
    await mkdir('artifacts/browser/fixtures', { recursive: true });
    const project = await mkdtemp(resolve('artifacts/browser/fixtures/boundaries-'));
    await mkdir(resolve(project, 'docs'));
    await writeFile(resolve(project, 'bijux.toml'), `[docs]\nbase_path = "${base}"\n`);
    await writeFile(resolve(project, 'docs/index.md'), '# Home\n\n[Guide](guide.md)\n');
    await writeFile(resolve(project, 'docs/guide.md'), '# Guide\n\n[Home](index.md)\n');
    await buildSite(project, 'artifacts/site');
    const child: ChildProcessWithoutNullStreams = spawn(process.execPath, ['packages/cli/dist/index.js', 'preview', '--project', project, '--site', 'artifacts/site']);
    try {
      const address = await new Promise<string>((done, fail) => {
        const timer = setTimeout(() => fail(new Error('preview did not start')), 15_000);
        let output = '';
        child.stdout.setEncoding('utf8');
        child.stdout.on('data', (data: string) => {
          output += data;
          const match = /^Preview (http:\/\/127\.0\.0\.1:\d+\/[^\s]*)\n/.exec(output);
          if (match?.[1]) { clearTimeout(timer); done(match[1]); }
        });
        child.once('error', (error) => { clearTimeout(timer); fail(error); });
        child.once('exit', () => { clearTimeout(timer); fail(new Error('preview exited')); });
      });
      const origin = new URL(address).origin;
      const unexpected: string[] = [];
      page.on('request', (request) => { if (new URL(request.url()).origin !== origin) unexpected.push(request.url()); });
      await page.goto(address);
      await expect(page.locator('[ping], [attributionsrc], link[rel="prerender"]')).toHaveCount(0);
      await page.locator('main').getByRole('link', { name: 'Guide' }).click();
      await expect(page.getByRole('heading', { name: 'Guide' })).toBeVisible();
      await expect(page.locator('[ping], [attributionsrc], link[rel="prerender"]')).toHaveCount(0);
      expect(unexpected).toEqual([]);
    } finally {
      if (child.exitCode === null && child.signalCode === null) { child.kill('SIGTERM'); await once(child, 'exit'); }
    }
  });
}
