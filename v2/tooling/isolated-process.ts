import { spawn } from 'node:child_process';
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
  let observer: ReturnType<typeof spawn> | undefined;
  let observerTimer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  const stopObserver = (): void => {
    if (observerTimer) { clearTimeout(observerTimer); observerTimer = undefined; }
    if (!observer) return;
    if (observer.pid !== undefined) {
      try { process.kill(-observer.pid, 'SIGKILL'); } catch { observer.kill('SIGKILL'); }
    }
    observer.stdout?.destroy();
    observer.unref();
  };
  const sample = (): void => {
    if (stopped || observer) return;
    const current = spawn('ps', ['-Ao', 'pid=,ppid=,pgid=,stat=,etime=,pcpu=,wchan=,comm='],
      { detached: true, stdio: ['ignore', 'pipe', 'ignore'], env: { ...process.env, LC_ALL: 'C' } });
    observer = current;
    const output: Buffer[] = [];
    let outputBytes = 0;
    let failure: string | undefined;
    observerTimer = setTimeout(() => { failure = 'process observation timed out'; stopObserver(); }, 2_000);
    current.stdout?.on('data', (chunk: Buffer) => {
      outputBytes += chunk.length;
      if (outputBytes > 4_194_304) { failure = 'process observation exceeded its output limit'; stopObserver(); }
      else output.push(chunk);
    });
    current.once('error', (error) => { failure = error.message; });
    current.once('close', (status) => {
      if (observer === current) {
        if (observerTimer) clearTimeout(observerTimer);
        observerTimer = undefined;
        observer = undefined;
      }
      if (stopped) return;
      if (failure || status !== 0) {
        samples.push({ milliseconds: Date.now() - started, processes: [], error: failure ?? 'process observation unavailable' });
        return;
      }
      const processes: ProcessObservation[] = [];
      for (const line of Buffer.concat(output).toString('utf8').split('\n')) {
        const match = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s+(\S+)\s+([\d.]+)\s+(\S+)\s+(.+?)\s*$/.exec(line);
        if (!match || Number(match[3]) !== child.pid) continue;
        processes.push({ pid: Number(match[1]), parent: Number(match[2]), state: match[4]!, elapsed: match[5]!,
          cpuPercent: Number(match[6]), waitChannel: match[7]!, command: basename(match[8]!) });
      }
      samples.push({ milliseconds: Date.now() - started, processes });
    });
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
  }).finally(() => { stopped = true; clearTimeout(timer); clearInterval(sampler); stopObserver(); process.off('SIGINT', interrupt); process.off('SIGTERM', interrupt); });
  return { status: interrupted ? 'interrupted' : timedOut ? 'timeout' : overflow ? 'output-limit' : result.exit === 0 && !spawnError ? 'passed' : 'failed',
    exit: result.exit, signal: result.signal, milliseconds: Date.now() - started,
    log: Buffer.concat([...chunks, ...(spawnError ? [Buffer.from(`\nProcess error: ${spawnError}\n`)] : [])]), samples };
}
