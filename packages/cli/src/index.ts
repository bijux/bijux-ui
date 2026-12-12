#!/usr/bin/env node
import { readFile } from 'node:fs/promises';
import { buildSite, checkSite, renderMarkdown } from '@bijux/ui-core';

async function main(args: string[]): Promise<void> {
  if (args.length === 2 && args[0] === 'render' && args[1]) {
    const source = await readFile(args[1], 'utf8');
    process.stdout.write(renderMarkdown(source));
    return;
  }
  if (args.length === 5 && (args[0] === 'build' || args[0] === 'check')
      && args[1] === '--project' && args[2] && args[3] === '--output' && args[4]) {
    await (args[0] === 'build' ? buildSite : checkSite)(args[2], args[4]);
    return;
  }
  throw new Error('Usage: bijux-ui render <markdown-file> | build|check --project <dir> --output <dir>');
}

main(process.argv.slice(2)).catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`${message}\n`);
  process.exitCode = 1;
});
