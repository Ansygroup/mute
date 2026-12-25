#!/usr/bin/env node
// Quarantine registry validation and flaky-failure classification for the sharded suite.
//
// Shard 3 was red for weeks without a named failing test, because nothing classified the
// failures the shards already produced. This tool does the two jobs that need no CI wiring:
// it refuses a quarantine registry that would become a graveyard (no owner, no measured
// rate, no expiry, a critical suite, a failure rate that means broken rather than flaky),
// and it reads a TAP artifact and names each failure's class, so a red shard becomes a
// table instead of a colour. Wiring it into the check workflow is the workflow owner's
// step; the exact text ships with the batch that adds this file.
//
// The registry is only as good as the rate a person writes into it: half or more failing on
// one SHA is treated as broken rather than flaky, and anything below half is accepted on
// trust. And a shard that ran nothing looks exactly like a shard that passed, so a summary
// with no tests, or with fewer tests than its plan announced, is a failure rather than a
// pass: a green from a shard that uploaded nothing is not a green.

import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export interface QuarantineEntry {
  test: string;
  owner: string;
  issue: string;
  added: string;
  expires: string;
  rate: string;
  class: string;
  critical?: boolean;
}

export const quarantineCap = 10;
export const quarantineMaxDays = 14;
export const quarantineClasses = ['timing', 'resource', 'sandbox', 'order'] as const;
// A flake in a safety invariant is a bug in the invariant, not a flaky test.
export const criticalSuites = ['approval', 'sandbox', 'vault', 'lanes'];

const day = 86_400_000;
const datePattern = /^\d{4}-\d{2}-\d{2}$/;

/** The measured rate an entry claims, as failed/total same-SHA runs, or undefined. */
export function parseRate(rate: unknown): { failed: number; total: number } | undefined {
  const match = /^(\d+)\/(\d+)\b/.exec(String(rate ?? ''));
  if (!match) return undefined;
  const failed = Number(match[1]);
  const total = Number(match[2]);
  if (!Number.isSafeInteger(failed) || !Number.isSafeInteger(total) || total < 1 || failed > total)
    return undefined;
  return { failed, total };
}

/**
 * What a measured same-SHA failure rate means. Half or more is broken: fix or revert,
 * never quarantine. Some but under half is a quarantine candidate with the rate recorded.
 * None is monitor-only; quarantining a passing test hides nothing but the truth.
 */
export function decideFlake(failed: number, total: number): 'broken' | 'quarantine' | 'monitor' {
  if (!Number.isSafeInteger(failed) || !Number.isSafeInteger(total) || total < 1 || failed < 0)
    throw new Error('A flake decision needs a measured failed/total count.');
  if (failed === 0) return 'monitor';
  return failed / total >= 0.5 ? 'broken' : 'quarantine';
}

/** Every reason a registry is not honest, empty when it is. */
export function validateQuarantine(
  entries: unknown,
  {
    today = new Date().toISOString().slice(0, 10),
    totalTests,
  }: { today?: string; totalTests?: number } = {},
): string[] {
  if (!Array.isArray(entries)) return ['quarantine registry is not a list'];
  const errors: string[] = [];
  if (entries.length > quarantineCap)
    errors.push(`quarantine cap: ${entries.length} entries, at most ${quarantineCap} allowed`);
  if (totalTests !== undefined && entries.length > Math.floor(totalTests * 0.02))
    errors.push(`quarantine cap: ${entries.length} entries is over 2% of ${totalTests} tests`);
  const seen = new Set<string>();
  for (const entry of entries as QuarantineEntry[]) {
    const name = typeof entry?.test === 'string' && entry.test ? entry.test : '(unnamed test)';
    if (seen.has(name)) errors.push(`${name}: quarantined twice`);
    seen.add(name);
    if (!entry?.test || !entry.owner || entry.owner === 'team' || !entry.issue || !entry.rate)
      errors.push(`${name}: owner, issue and measured rate are all required`);
    if (entry?.critical) errors.push(`${name}: a critical test can never be quarantined`);
    if (criticalSuites.some((suite) => name.toLowerCase().includes(suite)))
      errors.push(`${name}: critical suites (${criticalSuites.join(', ')}) are never quarantined`);
    if (!quarantineClasses.includes(entry?.class as (typeof quarantineClasses)[number]))
      errors.push(`${name}: class must be one of ${quarantineClasses.join(', ')}`);
    const rate = parseRate(entry?.rate);
    if (!rate)
      errors.push(`${name}: rate must start with failed/total, as in "3/10 same-SHA runs"`);
    else if (decideFlake(rate.failed, rate.total) !== 'quarantine')
      errors.push(
        `${name}: rate ${rate.failed}/${rate.total} is ${decideFlake(rate.failed, rate.total)}, not a quarantine candidate`,
      );
    if (!datePattern.test(entry?.added ?? '') || !datePattern.test(entry?.expires ?? ''))
      errors.push(`${name}: added and expires must be YYYY-MM-DD dates`);
    else {
      const days = (Date.parse(entry.expires) - Date.parse(entry.added)) / day;
      if (!(days >= 0 && days <= quarantineMaxDays))
        errors.push(`${name}: expiry window is ${days} days, at most ${quarantineMaxDays} allowed`);
      if (entry.expires < today)
        errors.push(`${name}: quarantine expired ${entry.expires} (owner ${entry.owner})`);
    }
  }
  return errors;
}

export type FailureClass = 'timeout' | 'resource' | 'sandbox' | 'abort' | 'assertion' | 'unknown';

const classPatterns: [FailureClass, RegExp][] = [
  ['resource', /EAGAIN|os error 11|ENOMEM|out of memory|resource temporarily unavailable/i],
  ['sandbox', /bwrap|bubblewrap|namespace|userns|apparmor/i],
  ['abort', /Assertion failed|SIGABRT|SIGSEGV|abort\(\)|InternalCallbackScope/i],
  ['timeout', /timed out|timeout|test did not finish/i],
  ['assertion', /AssertionError|assert\.|expected .* to (?:be|equal|match)|ERR_ASSERTION/i],
];

export function classifyFailure(text: string): FailureClass {
  for (const [name, pattern] of classPatterns) if (pattern.test(text)) return name;
  return 'unknown';
}

export interface TapSummary {
  tests: number;
  passed: number;
  failed: number;
  skipped: number;
  plan?: number;
  failures: { name: string; class: FailureClass }[];
}

/**
 * Read one shard's TAP output and name what failed and what kind of failure it was.
 * Diagnostics under a failing test (the indented YAML block node:test emits) decide the
 * class; the test name alone decides nothing.
 */
export function classifyTap(tap: string): TapSummary {
  const summary: TapSummary = { tests: 0, passed: 0, failed: 0, skipped: 0, failures: [] };
  let current: { name: string; diagnostics: string[] } | undefined;
  const finish = () => {
    if (!current) return;
    summary.failures.push({
      name: current.name,
      class: classifyFailure(current.diagnostics.join('\n')),
    });
    current = undefined;
  };
  for (const line of tap.split(/\r?\n/)) {
    const plan = /^1\.\.(\d+)\s*$/.exec(line.trim());
    if (plan) {
      summary.plan = Number(plan[1]);
      continue;
    }
    const result = /^(not ok|ok) \d+ - (.+)$/.exec(line);
    if (result) {
      finish();
      summary.tests += 1;
      const name = result[2].replace(/\s+#.*$/, '').trim();
      if (/#\s*SKIP/i.test(result[2])) summary.skipped += 1;
      else if (result[1] === 'ok') summary.passed += 1;
      else {
        summary.failed += 1;
        current = { name, diagnostics: [] };
      }
      continue;
    }
    if (current && /^\s+/.test(line)) current.diagnostics.push(line.trim());
  }
  finish();
  return summary;
}

/**
 * Why a shard's TAP cannot be read as a pass, empty when it can. A run that reported no
 * tests is the case this exists for: an empty artifact, a truncated one and a plan of 1..0
 * all read as clean to a summary that only counts failures.
 */
export function tapProblems(summary: TapSummary): string[] {
  const problems: string[] = [];
  if (summary.tests === 0) problems.push('no tests ran: the artifact holds no test results');
  if (summary.plan !== undefined && summary.tests < summary.plan)
    problems.push(`the plan announced ${summary.plan} tests but ${summary.tests} were counted`);
  return problems;
}

/** One digest table for the weekly quarantine review, soonest expiry first. */
export function quarantineDigest(
  entries: QuarantineEntry[],
  today = new Date().toISOString().slice(0, 10),
): string {
  if (!entries.length) return 'Quarantine registry is empty.';
  const lines = [
    '| test | owner | rate | class | expires | days left |',
    '|---|---|---|---|---|---|',
  ];
  for (const entry of [...entries].sort((a, b) => a.expires.localeCompare(b.expires)))
    lines.push(
      `| ${entry.test} | ${entry.owner} | ${entry.rate} | ${entry.class} | ${entry.expires} | ${Math.round((Date.parse(entry.expires) - Date.parse(today)) / day)} |`,
    );
  return lines.join('\n');
}

function main(argv: string[]): number {
  const [command, file] = argv;
  if (!command || !file) {
    console.error(
      'usage: node scripts/test-quarantine.ts validate|classify|digest <file> [--total <tests>]',
    );
    return 2;
  }
  let text: string;
  try {
    text = readFileSync(file, 'utf8');
  } catch {
    // A shard that crashed before writing its artifact uploads nothing rather than an empty
    // file (check.yml uploads with if-no-files-found: warn), so a missing artifact is a
    // failure here and not a crash with a stack trace.
    console.error(`${file} is missing: the shard wrote no TAP artifact`);
    return 1;
  }
  if (command === 'classify') {
    const summary = classifyTap(text);
    console.log(
      `${summary.tests} tests: ${summary.passed} passed, ${summary.failed} failed, ${summary.skipped} skipped`,
    );
    for (const failure of summary.failures) console.log(`  [${failure.class}] ${failure.name}`);
    const problems = tapProblems(summary);
    for (const problem of problems) console.error(problem);
    return summary.failed || problems.length ? 1 : 0;
  }
  const entries = JSON.parse(text) as QuarantineEntry[];
  if (command === 'digest') {
    console.log(quarantineDigest(entries));
    return 0;
  }
  if (command === 'validate') {
    const totalIndex = argv.indexOf('--total');
    const errors = validateQuarantine(entries, {
      totalTests: totalIndex > -1 ? Number(argv[totalIndex + 1]) : undefined,
    });
    for (const error of errors) console.error(error);
    if (!errors.length) console.log(`quarantine registry is honest: ${entries.length} entries`);
    return errors.length ? 1 : 0;
  }
  console.error(`unknown command ${command}`);
  return 2;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exit(main(process.argv.slice(2)));
}
