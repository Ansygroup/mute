import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { RuntimeOutputLimitError, RuntimeTimeLimitError, runProcess } from '../process.ts';
import type {
  CodingCli,
  CodingCliImplementer,
  CodingCliOutcome,
  CodingCliRun,
} from '../../ports/coding-cli.ts';
import { implementers, type ImplementerSpec } from './implementers.ts';

const probeMs = 10_000;
const gitMs = 30_000;
const runBytes = 8_000_000;
const diffBytes = 400_000;

async function git(cwd: string, args: string[], signal?: AbortSignal) {
  return runProcess('git', args, { cwd, signal, timeoutMs: gitMs, maxBytes: runBytes });
}

function statusPaths(status: string): string[] {
  return status
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => line.slice(2).trim() || line)
    .filter(Boolean);
}

function untrackedPaths(status: string): string[] {
  return status
    .split('\n')
    .filter((line) => line.startsWith('?? '))
    .map((line) => line.slice(3).trim())
    .filter(Boolean);
}

// An untracked file never appears in `git diff`, and a review that cannot see its contents cannot judge it. Each one is added as its own bounded block.
const untrackedFileBytes = 100_000;
const untrackedFiles = 20;

async function untrackedDiff(cwd: string, status: string): Promise<string> {
  const blocks: string[] = [];
  for (const path of untrackedPaths(status).slice(0, untrackedFiles)) {
    const content = await readFile(join(cwd, path), 'utf8').catch(() => null);
    if (content === null) continue;
    const body = content.slice(0, untrackedFileBytes);
    blocks.push(`--- untracked: ${path}\n${body
      .split('\n')
      .map((line) => `+${line}`)
      .join('\n')}`);
  }
  return blocks.join('\n');
}

function headOf(stdout: string): string {
  return stdout.trim();
}

// A CLI either prints one JSON document (Claude's -p mode) or plain text.
function readFinalMessage(stdout: string): string {
  const trimmed = stdout.trim();
  if (!trimmed) return '';
  try {
    const parsed = JSON.parse(trimmed) as Record<string, unknown>;
    for (const key of ['result', 'message', 'text', 'content']) {
      const value = parsed[key];
      if (typeof value === 'string' && value.trim()) return value.trim();
    }
  } catch {
    // Plain text output, kept as-is below.
  }
  return trimmed;
}

export interface CodingCliOptions {
  specs?: Partial<Record<CodingCliImplementer, ImplementerSpec>>;
}

export function codingCli(options: CodingCliOptions = {}): CodingCli {
  const specs = options.specs ?? implementers;

  async function detect(signal?: AbortSignal): Promise<CodingCliImplementer[]> {
    const found: CodingCliImplementer[] = [];
    for (const spec of Object.values(specs)) {
      if (!spec) continue;
      try {
        await runProcess(spec.command, spec.probe, { signal, timeoutMs: probeMs, maxBytes: 64_000 });
        found.push(spec.implementer);
      } catch {
        // A missing or failing CLI is not an error while detecting.
      }
    }
    return found;
  }

  async function run(input: CodingCliRun, signal?: AbortSignal): Promise<CodingCliOutcome> {
    const spec = specs[input.implementer];
    if (!spec) throw new Error(`Unknown coding CLI: ${String(input.implementer)}`);

    const before = await git(input.cwd, ['rev-parse', 'HEAD'], signal).catch(() => null);
    const headBefore = before ? headOf(before.stdout) : '';
    const started = Date.now();
    let timedOut = false;
    let exitCode = 0;
    let stdout = '';

    try {
      const result = await runProcess(spec.command, spec.args({ readOnly: input.readOnly }), {
        cwd: input.cwd,
        input: input.brief,
        signal,
        timeoutMs: input.timeoutMs,
        maxBytes: runBytes,
      });
      stdout = result.stdout;
      exitCode = result.exitCode;
    } catch (error) {
      if (error instanceof RuntimeTimeLimitError) timedOut = true;
      else if (error instanceof RuntimeOutputLimitError) exitCode = 1;
      else throw error;
    }

    const status = await git(input.cwd, ['status', '--porcelain'], signal).catch(() => null);
    const tracked = await git(input.cwd, ['diff', 'HEAD'], signal).catch(() => null);
    const after = await git(input.cwd, ['rev-parse', 'HEAD'], signal).catch(() => null);

    const statusText = status?.stdout ?? '';
    const touchedFiles = statusPaths(statusText);
    const untracked = await untrackedDiff(input.cwd, statusText);
    const diff = `${tracked?.stdout ?? ''}${untracked ? `\n${untracked}` : ''}`.slice(0, diffBytes);
    const commitDetected = Boolean(after && headOf(after.stdout) !== headBefore);

    return {
      implementer: input.implementer,
      exitCode,
      finalMessage: readFinalMessage(stdout),
      durationMs: Date.now() - started,
      touchedFiles,
      diff,
      commitDetected,
      readOnlyViolation: input.readOnly ? touchedFiles.length > 0 || diff.length > 0 : null,
      timedOut,
    };
  }

  return { detect, run };
}
