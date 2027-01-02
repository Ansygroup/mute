/**
 * Running a provider that is a separate program.
 *
 * Two shapes are needed: one that runs to completion and hands back its output (a
 * transcriber, a screenshot tool), and one that stays open and answers messages (an
 * MCP server). Both measure the same three things, because those are the numbers the
 * footprint report is built from: wall time, bytes out, and peak memory.
 */
import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';

export interface ProcessResult {
  readonly stdout: string;
  readonly stderr: string;
  readonly code: number | null;
  readonly wallMs: number;
  readonly peakRssMb?: number;
  readonly timedOut: boolean;
}

export class ProcessFailedError extends Error {
  constructor(
    readonly command: string,
    readonly result: ProcessResult,
  ) {
    super(
      `${command} exited ${String(result.code)}${result.timedOut ? ' after a timeout' : ''}` +
        (result.stderr.trim() ? `: ${result.stderr.trim().split('\n').slice(-3).join(' | ')}` : ''),
    );
    this.name = 'ProcessFailedError';
  }
}

/** Peak resident memory of a live process, on the systems that report it. */
async function peakRssMbOf(pid: number): Promise<number | undefined> {
  try {
    const status = await readFile(`/proc/${pid}/status`, 'utf8');
    const match = /VmHWM:\s+(\d+) kB/.exec(status);
    return match ? Math.round(Number(match[1]) / 1024) : undefined;
  } catch {
    return undefined;
  }
}

export interface RunOptions {
  readonly cwd?: string;
  readonly timeoutMs?: number;
  readonly stdin?: string;
  readonly env?: NodeJS.ProcessEnv;
}

/** Run a program to completion, sampling its memory while it runs. */
export async function runToCompletion(
  command: string,
  args: readonly string[],
  options: RunOptions = {},
): Promise<ProcessResult> {
  const began = performance.now();
  const child = spawn(command, [...args], {
    cwd: options.cwd,
    env: { ...process.env, ...options.env },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  let stdout = '';
  let stderr = '';
  let peak = 0;
  let timedOut = false;
  child.stdout.setEncoding('utf8');
  child.stderr.setEncoding('utf8');
  child.stdout.on('data', (chunk: string) => {
    stdout += chunk;
  });
  child.stderr.on('data', (chunk: string) => {
    stderr += chunk;
  });
  if (options.stdin !== undefined) child.stdin.end(options.stdin);
  else child.stdin.end();

  const sample = setInterval(() => {
    void peakRssMbOf(child.pid ?? 0).then((mb) => {
      if (mb !== undefined && mb > peak) peak = mb;
    });
  }, 25);
  sample.unref?.();

  const timer =
    options.timeoutMs !== undefined
      ? setTimeout(() => {
          timedOut = true;
          child.kill('SIGKILL');
        }, options.timeoutMs)
      : undefined;

  const code = await new Promise<number | null>((resolve, reject) => {
    child.once('error', reject);
    child.once('close', resolve);
  });
  if (timer) clearTimeout(timer);
  clearInterval(sample);
  const wallMs = Math.round(performance.now() - began);
  return {
    stdout,
    stderr,
    code,
    wallMs,
    timedOut,
    ...(peak > 0 ? { peakRssMb: peak } : {}),
  };
}

/**
 * Why the system's loader would refuse this binary, if it would.
 *
 * A file can exist, be executable, and still not start: a binary built against a newer
 * glibc than the machine has fails before its first line runs. `probe` that only checks
 * for the file says "ready" and the caller finds out at the first real request, so the
 * check asks the loader instead. On Windows and macOS there is nothing to ask and this
 * answers undefined.
 *
 * `ldd` runs the loader, not the program. It is the same binary this provider is about
 * to execute, so it is not a new trust decision.
 */
export async function loaderComplaint(binary: string): Promise<string | undefined> {
  if (process.platform !== 'linux') return undefined;
  try {
    const result = await runToCompletion('ldd', [binary], { timeoutMs: 5000 });
    const text = `${result.stdout}\n${result.stderr}`;
    const missing = /version `([^']+)' not found/.exec(text);
    if (missing) return `needs ${missing[1]}, which this system does not have`;
    if (/not a dynamic executable/i.test(text)) return undefined;
    if (/=>\s+not found/.test(text)) {
      const lib = /(\S+)\.so[^\s]*\s+=>\s+not found/.exec(text)?.[1];
      return lib ? `needs ${lib}, which is not installed` : 'a library it needs is not installed';
    }
    return undefined;
  } catch {
    return undefined;
  }
}

export interface JsonlSession {
  /** Send one message. */
  send(message: unknown): void;
  /** The next message that answers, or a timeout. */
  next(timeoutMs: number): Promise<unknown>;
  close(): void;
}

/**
 * Start a program that speaks one JSON object per line and stays open - the MCP
 * stdio shape. Reading is buffered because a message can arrive in pieces.
 */
export function openJsonlSession(
  command: string,
  args: readonly string[],
  options: RunOptions = {},
): JsonlSession {
  const child = spawn(command, [...args], {
    cwd: options.cwd,
    env: { ...process.env, ...options.env },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  let buffer = '';
  const queue: unknown[] = [];
  const waiting: ((value: unknown) => void)[] = [];
  let stderr = '';
  child.stdout.setEncoding('utf8');
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (chunk: string) => {
    stderr = (stderr + chunk).slice(-4000);
  });
  child.stdout.on('data', (chunk: string) => {
    buffer += chunk;
    let newline = buffer.indexOf('\n');
    while (newline !== -1) {
      const line = buffer.slice(0, newline).trim();
      buffer = buffer.slice(newline + 1);
      if (line) {
        let parsed: unknown;
        try {
          parsed = JSON.parse(line);
        } catch {
          parsed = { unparsed: line };
        }
        const waiter = waiting.shift();
        if (waiter) waiter(parsed);
        else queue.push(parsed);
      }
      newline = buffer.indexOf('\n');
    }
  });

  return {
    send(message) {
      child.stdin.write(`${JSON.stringify(message)}\n`);
    },
    next(timeoutMs) {
      const queued = queue.shift();
      if (queued !== undefined) return Promise.resolve(queued);
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          reject(
            new Error(
              `${command} did not answer within ${timeoutMs} ms${stderr ? ` (${stderr.trim().split('\n').slice(-2).join(' | ')})` : ''}`,
            ),
          );
        }, timeoutMs);
        waiting.push((value) => {
          clearTimeout(timer);
          resolve(value);
        });
      });
    },
    close() {
      child.kill('SIGKILL');
    },
  };
}
