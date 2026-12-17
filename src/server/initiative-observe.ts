import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { Candidate } from './initiative-candidates.ts';
import type { DigestItem } from './initiative-digest.ts';
import type { PolicyView } from './initiative-policy.ts';
import type { SweepResult } from './initiative-sweep.ts';

/*
 * Observe-only: the layer watches, writes what it found, and does nothing else.
 *
 * The owner gets to see the layer think before he lets it act. That is his decision, so the lock that
 * keeps it harmless is NOT the flag. `MUTE_INITIATIVE` decides whether the loop runs at all; this
 * decides what it may do, and it is a constant in code with no environment variable behind it. A
 * flipped flag starts the loop in observe mode, not a loop that can send.
 *
 * The guard is a function every path that could reach outside must call. Today there is exactly one
 * such path - none - but the refusal exists so the first one added has to argue with it rather than
 * quietly pass.
 */

/** Hard-wired. Not read from the environment, by design. */
export const observeOnly = true as const;

export type OutsideAction =
  | 'send_message'
  | 'desktop_act'
  | 'overlay_annotate'
  | 'session_resume'
  | 'session_stop'
  | 'pay'
  | 'sign_in'
  | 'share_file';

export class ObserveOnlyRefusal extends Error {
  constructor(readonly action: OutsideAction) {
    super(
      `Observe-only: "${action}" is refused. The initiative layer watches and records; it does not act, and no flag turns that off.`,
    );
    this.name = 'ObserveOnlyRefusal';
  }
}

/** Throws for anything that would reach outside the layer. Call it before the act, not after. */
export function refuseOutsideObserve(action: OutsideAction): never {
  if (observeOnly) throw new ObserveOnlyRefusal(action);
  // Unreachable while observeOnly is a constant; kept so the compiler sees the never return.
  throw new ObserveOnlyRefusal(action);
}

export interface ObserveReport {
  at: string;
  found: number;
  recorded: number;
  closed: number;
  failed: string[];
  open: number;
  /** The digest that would have been sent, or null with the reason it would not have been. */
  digest: string | null;
  digestReason: string;
  watchers: { live: number; dormant: number; dormantNames: string[] };
  /** What the layer refused to do this pass, and why. Empty is the expected answer. */
  refused: string[];
}

export interface ObserveInputs {
  sweep(): Promise<SweepResult>;
  candidates(): Promise<Candidate[]>;
  policy(): Promise<PolicyView>;
  digest(input: { open: number; items: DigestItem[] }): {
    send: boolean;
    reason: string;
    text?: string;
  };
  now?: () => number;
}

/** One pass: read, record, report. No send, no click, no model call of its own. */
export async function observePass(inputs: ObserveInputs): Promise<ObserveReport> {
  const now = inputs.now ?? Date.now;
  const result = await inputs.sweep();
  const candidates = await inputs.candidates();
  const open = candidates.filter((candidate) => candidate.state === 'open').length;
  const policy = await inputs.policy();
  const digest = inputs.digest({ open, items: itemsFromCandidates(candidates) });
  return {
    at: new Date(now()).toISOString(),
    found: result.found,
    recorded: result.recorded,
    closed: result.closed,
    failed: result.failed,
    open,
    digest: digest.send ? (digest.text ?? null) : null,
    digestReason: digest.reason,
    watchers: {
      live: policy.live,
      dormant: policy.dormant,
      dormantNames: policy.watchers
        .filter((watcher) => watcher.state === 'dormant')
        .map((watcher) => watcher.name),
    },
    refused: [],
  };
}

/** The stable path the owner reads: one JSON file per owner, overwritten each pass. */
export const observeReportPath = (dataRoot: string): string =>
  join(dataRoot, 'initiative', 'observe.json');

export async function writeObserveReport(path: string, report: ObserveReport): Promise<string> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  return path;
}

/**
 * The cadence. Started only when `MUTE_INITIATIVE` is on, and it does one thing per tick: read,
 * record, write the report. It never sends and never acts, and the guard above is why.
 */
export const observeEveryMs = 5 * 60_000;

export function createObserveLoop(options: {
  run: () => Promise<ObserveReport>;
  write: (report: ObserveReport) => Promise<unknown>;
  everyMs?: number;
  onError?: (error: unknown) => void;
}) {
  const everyMs = options.everyMs ?? observeEveryMs;
  let timer: NodeJS.Timeout | undefined;
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      await options.write(await options.run());
    } catch (error) {
      options.onError?.(error);
    } finally {
      running = false;
    }
  };
  return {
    /** Runs one pass now, so a boot does not wait five minutes for the first report. */
    tick,
    start() {
      timer ??= setInterval(() => void tick(), everyMs);
      timer.unref?.();
    },
    stop() {
      if (timer) clearInterval(timer);
      timer = undefined;
    },
  };
}

/**
 * The open candidates as digest items: one line each, keyed the way the watcher keyed it, so the
 * report says what was found rather than only how many. The evidence is summarised, not dumped.
 */
export function itemsFromCandidates(candidates: Candidate[]): DigestItem[] {
  return candidates
    .filter((candidate) => candidate.state === 'open')
    .map((candidate) => {
      const evidence = candidate.evidence as Record<string, unknown> | null;
      const detail =
        evidence && typeof evidence === 'object'
          ? Object.entries(evidence)
              .slice(0, 2)
              .map(([key, value]) => `${key}: ${String(value).slice(0, 80)}`)
              .join(', ')
          : '';
      return {
        watcher: candidate.watcher,
        key: candidate.key,
        title: `${candidate.watcher} · ${candidate.key}`,
        lines: detail ? [detail] : [],
      };
    });
}
