import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';

let process_: ChildProcessWithoutNullStreams;
let url: string;

test.beforeAll(async () => {
  await mkdir('artifacts/browser/fixtures', { recursive: true });
  const project = await mkdtemp(resolve('artifacts/browser/fixtures/diagnostic-'));
  await mkdir(resolve(project, 'docs'));
  await writeFile(resolve(project, 'docs/index.md'), '# Available\n\nReadable content.\n');
  await writeFile(resolve(project, 'docs/missing.md'), '!!! note\n    Unsupported\n');
  process_ = spawn(process.execPath, ['packages/cli/dist/index.js', 'preview', '--diagnostic', '--project', project, '--source', 'docs']);
  let errors = '';
  process_.stderr.setEncoding('utf8');
  process_.stderr.on('data', (data: string) => { errors += data; });
  url = await new Promise<string>((done, fail) => {
    const timer = setTimeout(() => fail(new Error('diagnostic preview did not start')), 15_000);
    let output = '';
    process_.stdout.setEncoding('utf8');
    process_.stdout.on('data', (data: string) => {
      output += data;
      const match = /^Diagnostic preview (http:\/\/127\.0\.0\.1:\d+\/)\n/.exec(output);
      if (match?.[1]) { clearTimeout(timer); done(match[1]); }
    });
    process_.once('error', (error) => { clearTimeout(timer); fail(error); });
    process_.once('exit', () => { clearTimeout(timer); fail(new Error(`diagnostic preview exited: ${errors}`)); });
  });
});

test.afterAll(async () => {
  if (process_ && process_.exitCode === null && process_.signalCode === null) {
    process_.kill('SIGTERM');
    await once(process_, 'exit');
  }
});

test('diagnostic preview labels omissions and serves only the supported snapshot', async ({ page }) => {
  const response = await page.goto(url);
  expect(response?.headers()['content-security-policy']).toContain("default-src 'none'");
  await expect(page.getByRole('status')).toContainText('incomplete and not publishable');
  await expect(page.getByText('missing.md — not rendered')).toBeVisible();
  await page.getByRole('link', { name: 'index.md' }).click();
  await expect(page.getByRole('heading', { name: 'Available' })).toBeVisible();
  await expect(page.getByRole('status')).toContainText('incomplete and not publishable');
});
