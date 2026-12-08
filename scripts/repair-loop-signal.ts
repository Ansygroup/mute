#!/usr/bin/env node
// Finds the one signal a repair round acts on.
// The signal is the newest commit on main with a completed check run that did not succeed.
// Scans only commits newer than the last one a round checked, kept in a state file.
// A docs commit written by a workflow carries no check runs at all, so "the newest commit
// On main" was a condition that could never hold and the loop waited while main was red.
// Missing state file: the window falls back to the last 24 hours, so a lost file costs a
// Wider scan, never a missed failure.
// Usage: GITHUB_TOKEN=... pnpm exec tsx scripts/repair-loop-signal.ts --repo owner/name
// Options: --state path --now ISO --dry-run
// Prints one JSON object: the signal or null, the commits scanned, the skipped commits,
// The window, and the counters read from the state file.

import { readFileSync, writeFileSync } from 'node:fs';

// A cancelled run on main is almost always a run superseded by a newer commit, and
// Treating it as a defect is how a loop picks a fix for something that is not broken.
// Only a run that ran to a failing end counts; cancelled runs are reported as skipped.
const failing = new Set(['failure', 'timed_out', 'startup_failure']);
const fallbackHours = 24;
const api = 'https://api.github.com';

export interface CheckRun {
  name: string;
  conclusion: string | null;
  details_url?: string | null;
}

export interface Signal {
  sha: string;
  committed_at: string | null;
  checks: { name: string; conclusion: string; details_url: string | null }[];
}

export interface Skipped {
  sha: string;
  cancelled: string[];
}

export interface State {
  last_checked_sha?: string | null;
  last_checked_at?: string | null;
  rounds?: number;
  found_red?: number;
  prs_opened?: number;
  wrong_picks?: number;
}

export type FetchLike = (
  url: string,
  init: { headers: Record<string, string> },
) => Promise<{ ok: boolean; status: number; json: () => Promise<unknown> }>;

interface CommitsPage {
  sha: string;
  commit?: { committer?: { date?: string }; author?: { date?: string } };
}

interface RunsPage {
  check_runs?: CheckRun[];
}

export function windowStart(input: {
  lastCheckedAt?: string | null;
  now: Date;
  hours?: number;
}): number {
  // A state file with a time wins; otherwise the clock decides.
  // The time alone is not enough: if a round stopped for weeks the scan would walk every
  // Commit since, so the window never reaches further back than the fallback.
  const hours = input.hours ?? fallbackHours;
  const fallback = input.now.getTime() - hours * 3_600_000;
  if (input.lastCheckedAt) {
    const since = Date.parse(input.lastCheckedAt);
    if (Number.isFinite(since)) return Math.max(since, fallback);
  }
  return fallback;
}

export function readState(path: string): State {
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as State;
  } catch {
    return {};
  }
}

export function writeState(path: string, state: State): void {
  writeFileSync(path, `${JSON.stringify(state, null, 2)}\n`);
}

async function json(fetchImpl: FetchLike, url: string, token: string): Promise<unknown> {
  const response = await fetchImpl(url, {
    headers: {
      authorization: `Bearer ${token}`,
      accept: 'application/vnd.github+json',
      'user-agent': 'mute-repair-loop',
    },
  });
  if (!response.ok) throw new Error(`${url} answered ${response.status}`);
  return response.json();
}

// The newest commit inside the window that carries a completed non-success check.
// A commit with no check runs is passed over, not treated as a failure and not treated
// As the end of the scan: that is the case a docs push produces.
export async function findSignal(input: {
  fetchImpl: FetchLike;
  token: string;
  repo: string;
  since: number;
  lastCheckedSha?: string | null;
  maxCommits?: number;
}): Promise<{ signal: Signal | null; scanned: string[]; skipped: Skipped[]; head: string | null }> {
  const maxCommits = input.maxCommits ?? 100;
  const commits = (await json(
    input.fetchImpl,
    `${api}/repos/${input.repo}/commits?sha=main&per_page=${maxCommits}`,
    input.token,
  )) as CommitsPage[];
  const scanned: string[] = [];
  const skipped: Skipped[] = [];
  const head = commits[0]?.sha ?? null;
  for (const commit of commits) {
    if (commit.sha === input.lastCheckedSha) break;
    const at = Date.parse(commit.commit?.committer?.date ?? commit.commit?.author?.date ?? '');
    if (Number.isFinite(at) && at < input.since) break;
    scanned.push(commit.sha);
    const runs = (await json(
      input.fetchImpl,
      `${api}/repos/${input.repo}/commits/${commit.sha}/check-runs?per_page=100`,
      input.token,
    )) as RunsPage;
    const red = (runs.check_runs ?? []).filter(
      (run) => run.conclusion !== null && failing.has(run.conclusion),
    );
    if (red.length === 0) {
      const cancelled = (runs.check_runs ?? []).filter((run) => run.conclusion === 'cancelled');
      if (cancelled.length > 0)
        skipped.push({ sha: commit.sha, cancelled: cancelled.map((run) => run.name) });
      continue;
    }
    return {
      signal: {
        sha: commit.sha,
        committed_at: commit.commit?.committer?.date ?? null,
        checks: red.map((run) => ({
          name: run.name,
          conclusion: run.conclusion ?? 'unknown',
          details_url: run.details_url ?? null,
        })),
      },
      scanned,
      skipped,
      head,
    };
  }
  return { signal: null, scanned, skipped, head };
}

export interface Options {
  repo: string;
  state: string;
  now?: string;
  dryRun: boolean;
}

export function parseArgs(argv: string[]): Options {
  const options: Options = {
    repo: 'Ansygroup/mute',
    state: '/tmp/mute-repair-state.json',
    dryRun: false,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];
    if (flag === '--repo') options.repo = argv[++index] ?? options.repo;
    else if (flag === '--state') options.state = argv[++index] ?? options.state;
    else if (flag === '--now') options.now = argv[++index];
    else if (flag === '--dry-run') options.dryRun = true;
  }
  return options;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const token = process.env.GITHUB_TOKEN;
  if (!token) throw new Error('GITHUB_TOKEN is not set.');
  const now = options.now ? new Date(options.now) : new Date();
  const state = readState(options.state);
  const since = windowStart({ lastCheckedAt: state.last_checked_at, now });
  const found = await findSignal({
    fetchImpl: fetch as unknown as FetchLike,
    token,
    repo: options.repo,
    since,
    lastCheckedSha: state.last_checked_sha,
  });
  const next: State = {
    ...state,
    last_checked_sha: found.head ?? state.last_checked_sha ?? null,
    last_checked_at: now.toISOString(),
  };
  if (!options.dryRun) writeState(options.state, next);
  console.log(
    JSON.stringify(
      {
        signal: found.signal,
        scanned: found.scanned,
        skipped: found.skipped,
        window_from: new Date(since).toISOString(),
        last_checked_sha: state.last_checked_sha ?? null,
        counters: {
          rounds: state.rounds ?? 0,
          found_red: state.found_red ?? 0,
          prs_opened: state.prs_opened ?? 0,
          wrong_picks: state.wrong_picks ?? 0,
        },
        state_written: !options.dryRun,
      },
      null,
      2,
    ),
  );
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((error: Error) => {
    console.error(`repair-loop-signal: ${error.message}`);
    process.exit(1);
  });
}
