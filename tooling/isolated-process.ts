import { spawn, spawnSync } from 'node:child_process';
import { basename } from 'node:path';

interface ProcessObservation { pid: number; parent: number; state: string; elapsed: string; cpuPercent: number; waitChannel: string; command: string }
interface ProcessSample { milliseconds: number; processes: ProcessObservation[]; error?: string }

export interface IsolatedResult {
  status: 'passed' | 'failed' | 'interrupted' | 'timeout' | 'output-limit';
  exit: number | null;
  signal: string | null;
  milliseconds: number;
  log: Buffer;
  samples: ProcessSample[];
}

/** Run one Unix process group with bounded time and captured output. */
export async function runIsolated(program: string, args: string[], cwd: string, env: NodeJS.ProcessEnv, timeout: number, maxBytes = 8_388_608, sampleInterval = 15_000): Promise<IsolatedResult> {
  const started = Date.now();
  const chunks: Buffer[] = [];
  let bytes = 0;
  let timedOut = false;
  let overflow = false;
  let interrupted = false;
  let spawnError: string | undefined;
  const child = spawn(program, args, { cwd, env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
  const samples: ProcessSample[] = [];
  const sample = (): void => {
    const result = spawnSync('ps', ['-Ao', 'pid=,ppid=,pgid=,stat=,etime=,pcpu=,wchan=,comm='],
      { encoding: 'utf8', timeout: 2_000, maxBuffer: 4_194_304, env: { ...process.env, LC_ALL: 'C' } });
    if (result.error || result.status !== 0) {
      samples.push({ milliseconds: Date.now() - started, processes: [], error: result.error?.message ?? 'process observation unavailable' });
      return;
    }
    const processes: ProcessObservation[] = [];
    for (const line of result.stdout.split('\n')) {
      const match = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s+(\S+)\s+([\d.]+)\s+(\S+)\s+(.+?)\s*$/.exec(line);
      if (!match || Number(match[3]) !== child.pid) continue;
      processes.push({ pid: Number(match[1]), parent: Number(match[2]), state: match[4]!, elapsed: match[5]!,
        cpuPercent: Number(match[6]), waitChannel: match[7]!, command: basename(match[8]!) });
    }
    samples.push({ milliseconds: Date.now() - started, processes });
  };
  const terminate = (): void => {
    if (child.pid === undefined) return;
    try { process.kill(-child.pid, 'SIGKILL'); } catch { /* The isolated process group may have exited. */ }
  };
  const collect = (chunk: Buffer): void => {
    bytes += chunk.length;
    if (bytes > maxBytes) { overflow = true; terminate(); return; }
    chunks.push(chunk);
  };
  child.stdout.on('data', collect);
  child.stderr.on('data', collect);
  const timer = setTimeout(() => { timedOut = true; terminate(); }, timeout);
  const interrupt = (): void => { interrupted = true; terminate(); };
  process.on('SIGINT', interrupt);
  process.on('SIGTERM', interrupt);
  sample();
  const sampler = setInterval(sample, sampleInterval);
  const result = await new Promise<{ exit: number | null; signal: NodeJS.Signals | null }>((done) => {
    child.once('error', (error) => { spawnError = error.message; });
    child.once('close', (exit, signal) => done({ exit, signal }));
  }).finally(() => { clearTimeout(timer); clearInterval(sampler); process.off('SIGINT', interrupt); process.off('SIGTERM', interrupt); });
  return { status: interrupted ? 'interrupted' : timedOut ? 'timeout' : overflow ? 'output-limit' : result.exit === 0 && !spawnError ? 'passed' : 'failed',
    exit: result.exit, signal: result.signal, milliseconds: Date.now() - started,
    log: Buffer.concat([...chunks, ...(spawnError ? [Buffer.from(`\nProcess error: ${spawnError}\n`)] : [])]), samples };
}
