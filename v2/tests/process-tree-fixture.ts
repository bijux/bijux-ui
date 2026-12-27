import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';

const marker = process.argv[3];
if (!marker) throw new Error('marker path is required');
if (process.argv[2] === 'flood') {
  process.stdout.write('x'.repeat(4096));
  setInterval(() => {}, 1_000);
} else if (process.argv[2] === 'child') {
  process.stdout.write('child-ready\n');
  setTimeout(() => writeFileSync(marker, 'unexpected survivor'), 5_000);
} else {
  const child = spawn(process.execPath, [import.meta.filename, 'child', marker], { stdio: ['ignore', 'pipe', 'ignore'] });
  child.stdout.pipe(process.stdout);
  setInterval(() => {}, 1_000);
}
