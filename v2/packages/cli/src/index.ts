#!/usr/bin/env node
import { readFile } from 'node:fs/promises';
import { analyzeLegacyConfiguration, buildSite, checkSite, inspectProject, planSite, renderMarkdown } from '@bijux/ui-core';
import { previewDiagnostic, previewSite } from './preview.js';
import { previewIsolatedSite } from './isolated-preview.js';

async function main(args: string[]): Promise<void> {
  if (args.length === 1 && args[0] === '--version') {
    const manifest: unknown = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
    if (typeof manifest !== 'object' || manifest === null || !('version' in manifest) || typeof manifest.version !== 'string') {
      throw new Error('CLI package version is missing');
    }
    process.stdout.write(`bijux-ui ${manifest.version}\n`);
    return;
  }
  if (args.length === 2 && args[0] === 'render' && args[1]) {
    const bytes = await readFile(args[1]);
    let source: string;
    try { source = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes); }
    catch { throw new Error(`invalid Markdown UTF-8: ${args[1]}`); }
    process.stdout.write(renderMarkdown(source));
    return;
  }
  if (args.length === 5 && args[0] === 'inspect' && args[1] === '--project' && args[2]
      && args[3] === '--source' && args[4]) {
    const result = await inspectProject(args[2], args[4]);
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    process.stderr.write(`Inspected ${result.inputs.length} inputs; ${result.diagnostics.length} diagnostics. No site was built.\n`);
    if (result.diagnostics.length) process.exitCode = 1;
    return;
  }
  if (args.length === 4 && args[0] === 'migrate' && args[1] === '--dry-run' && args[2] === '--project' && args[3]) {
    const result = await analyzeLegacyConfiguration(args[3]);
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    process.stderr.write('Legacy configuration analysis is incomplete; no files were changed.\n');
    process.exitCode = 1;
    return;
  }
  if (args.length === 3 && args[0] === 'plan' && args[1] === '--project' && args[2]) {
    process.stdout.write(`${JSON.stringify(await planSite(args[2]), null, 2)}\n`);
    return;
  }
  if ((args.length === 20 || args.length === 22) && args[0] === 'preview' && args[1] === '--isolated'
      && args[2] === '--project' && args[3] && args[4] === '--site' && args[5]
      && args[6] === '--bundle-root' && args[7] && args[8] === '--manifest' && args[9]
      && args[10] === '--manifest-sha256' && args[11] && args[12] === '--target' && args[13]
      && args[14] === '--marker' && args[15] && args[16] === '--entry' && args[17]
      && args[18] === '--frame-title' && args[19]
      && (args.length === 20 || (args[20] === '--port' && /^\d+$/.test(args[21] ?? '')))) {
    const result = await previewIsolatedSite(args[3], args[5], args[7], args[9], args[11], args[13], args[15], args[17], args.length === 22 ? Number(args[21]) : 0, args[19]);
    process.stdout.write(`Isolated preview ${result.url}\n`);
    process.stderr.write(`Local isolated origin ${result.assetOrigin}; derived response sha256 ${result.responseSha256}\n`);
    return;
  }
  if ((args.length === 5 || args.length === 7) && args[0] === 'preview' && args[1] === '--project' && args[2]
      && args[3] === '--site' && args[4] && (args.length === 5 || (args[5] === '--port' && /^\d+$/.test(args[6] ?? '')))) {
    const { url } = await previewSite(args[2], args[4], args.length === 7 ? Number(args[6]) : 0);
    process.stdout.write(`Preview ${url}\n`);
    return;
  }
  if ((args.length === 6 || args.length === 8) && args[0] === 'preview' && args[1] === '--diagnostic'
      && args[2] === '--project' && args[3] && args[4] === '--source' && args[5]
      && (args.length === 6 || (args[6] === '--port' && /^\d+$/.test(args[7] ?? '')))) {
    const { url, rendered } = await previewDiagnostic(args[3], args[5], args.length === 8 ? Number(args[7]) : 0);
    process.stdout.write(`Diagnostic preview ${url}\n`);
    process.stderr.write(`Incomplete and not publishable: ${rendered} documents rendered.\n`);
    return;
  }
  if (args.length === 5 && (args[0] === 'build' || args[0] === 'check')
      && args[1] === '--project' && args[2]
      && args[3] === (args[0] === 'build' ? '--output' : '--site') && args[4]) {
    await (args[0] === 'build' ? buildSite : checkSite)(args[2], args[4]);
    return;
  }
  throw new Error('Usage: bijux-ui --version | render <file> | inspect --project <dir> --source <dir> | migrate --dry-run --project <dir> | plan --project <dir> | preview --project <dir> --site <dir> [--port <number>] | preview --diagnostic --project <dir> --source <dir> [--port <number>] | build --project <dir> --output <dir> | check --project <dir> --site <dir>');
}

main(process.argv.slice(2)).catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`${message}\n`);
  process.exitCode = 1;
});
