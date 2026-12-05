import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type {
  CodingCli,
  CodingCliImplementer,
  CodingCliOutcome,
  ProcessRun,
} from '../ports/coding-cli.ts';

const gateMs = 15 * 60 * 1000;
const gateBytes = 400_000;

export interface DelegateCodeInput {
  cli: CodingCli;
  run: ProcessRun;
  repoRoot: string;
  brief: string;
  implementer: CodingCliImplementer;
  readOnly?: boolean;
  gates?: string[];
  timeoutMs?: number;
  signal?: AbortSignal;
}

export interface GateResult {
  command: string;
  exitCode: number;
  output: string;
}

export interface DelegateCodeResult {
  outcome: CodingCliOutcome;
  worktree: string;
  gates: GateResult[];
  passed: boolean;
  kept: boolean;
}

function shell(): [string, string[]] {
  return process.platform === 'win32' ? ['cmd', ['/d', '/s', '/c']] : ['/bin/sh', ['-lc']];
}

async function git(
  run: ProcessRun,
  cwd: string,
  args: string[],
  signal?: AbortSignal,
) {
  return run('git', args, { cwd, signal, timeoutMs: 60_000, maxBytes: 200_000 });
}

export async function delegateCode(input: DelegateCodeInput): Promise<DelegateCodeResult> {
  const worktree = await mkdtemp(join(tmpdir(), 'mute-delegate-'));
  const added = await git(
    input.run,
    input.repoRoot,
    ['worktree', 'add', '--detach', worktree, 'HEAD'],
    input.signal,
  );
  if (added.exitCode !== 0) {
    await rm(worktree, { recursive: true, force: true });
    throw new Error('The delegated workspace could not be prepared.');
  }

  let outcome: CodingCliOutcome;
  try {
    outcome = await input.cli.run(
      {
        implementer: input.implementer,
        brief: input.brief,
        cwd: worktree,
        readOnly: input.readOnly === true,
        timeoutMs: input.timeoutMs,
      },
      input.signal,
    );
  } catch (error) {
    await rm(worktree, { recursive: true, force: true });
    throw error;
  }

  const gates: GateResult[] = [];
  const [command, prefix] = shell();
  for (const gate of input.gates ?? []) {
    const result = await input.run(command, [...prefix, gate], {
      cwd: worktree,
      signal: input.signal,
      timeoutMs: gateMs,
      maxBytes: gateBytes,
    }).catch(() => null);
    gates.push({
      command: gate,
      exitCode: result?.exitCode ?? 1,
      output: `${result?.stdout ?? ''}${result?.stderr ?? ''}`.slice(0, 4_000),
    });
  }

  const passed =
    !outcome.timedOut &&
    outcome.exitCode === 0 &&
    !outcome.commitDetected &&
    outcome.readOnlyViolation !== true &&
    gates.every((gate) => gate.exitCode === 0);

  // A clean run with nothing to review leaves no worktree behind. Anything the implementer changed stays for the owner to inspect and land.
  const empty = outcome.touchedFiles.length === 0 && outcome.diff.length === 0;
  const kept = !empty;
  if (!kept) {
    await git(input.run, input.repoRoot, ['worktree', 'remove', '--force', worktree], input.signal);
  }

  return { outcome, worktree: kept ? worktree : '', gates, passed, kept };
}

export interface LandCodeInput {
  run: ProcessRun;
  worktree: string;
  branch: string;
  message: string;
  signal?: AbortSignal;
}

export async function landCode(input: LandCodeInput): Promise<{ commit: string; branch: string }> {
  const created = await git(input.run, input.worktree, ['switch', '-c', input.branch], input.signal);
  if (created.exitCode !== 0) throw new Error('The reviewed branch could not be created.');
  const staged = await git(input.run, input.worktree, ['add', '-A'], input.signal);
  if (staged.exitCode !== 0) throw new Error('The reviewed changes could not be staged.');
  const committed = await git(
    input.run,
    input.worktree,
    ['commit', '-m', input.message],
    input.signal,
  );
  if (committed.exitCode !== 0) throw new Error('The reviewed changes could not be committed.');
  const head = await git(input.run, input.worktree, ['rev-parse', 'HEAD'], input.signal);
  return { commit: head.stdout.trim(), branch: input.branch };
}
