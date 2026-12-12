#!/usr/bin/env node
import { readFile } from 'node:fs/promises';
import { renderMarkdown } from '@bijux/ui-core';

async function main(args: string[]): Promise<void> {
  if (args.length !== 2 || args[0] !== 'render' || !args[1]) {
    throw new Error('Usage: bijux-ui render <markdown-file>');
  }
  const source = await readFile(args[1], 'utf8');
  process.stdout.write(renderMarkdown(source));
}

main(process.argv.slice(2)).catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`${message}\n`);
  process.exitCode = 1;
});
