#!/usr/bin/env node
// Refuses a pull request whose body carries no evidence that the change was checked.
// A gate is only real when it refuses a case that skipped it, so this runs in CI on every
// Pull request and fails with the two lines the body is missing.
// Usage: PR_BODY="..." node --experimental-transform-types scripts/pr-evidence.ts
//        PR_BODY_FILE=/tmp/pr-body.md HEAD_SHA=... node --experimental-transform-types scripts/pr-evidence.ts
// Exits 0 when the body carries both lines, 1 when one is missing, and 2 when the body is empty.

import { readFileSync } from 'node:fs';
import { BEGIN, END } from './pr-evidence-body.mjs';

export interface Requirement {
  key: string;
  rule: string;
}

export const requirements: Requirement[] = [
  {
    key: 'Verification',
    rule: 'a line starting with `Verification:` that holds the command you ran and the line it printed, in backticks',
  },
  {
    key: 'Adversarial',
    rule: 'a line starting with `Adversarial:` that holds the case you tried against the change, or that you found none',
  },
];

// A line that names a requirement and carries something after the colon. A bare heading is not
// Evidence: "Verification:" alone says a check happened without showing one.
function valueOf(body: string, key: string): string | null {
  const match = new RegExp(`^[*-]*\\s*${key}\\s*:\\s*(.+)$`, 'im').exec(body);
  return match ? match[1].trim() : null;
}

// The sha the written block names, or null when the body carries no block. The block belongs to
// `pr-evidence-write.yml`, and the sha in it is a claim about the head it was written for: a
// rebase moves the head and leaves the claim behind, so the claim has to be refused rather than
// believed. A body written by hand is not held to this, because it names no block.
function namedSha(body: string): string | null {
  const start = body.indexOf(BEGIN);
  if (start === -1) return null;
  const end = body.indexOf(END, start + BEGIN.length);
  const block = end === -1 ? body.slice(start) : body.slice(start, end);
  return /(?<![0-9a-f])[0-9a-f]{7,40}(?![0-9a-f])/.exec(block)?.[0] ?? null;
}

export function missingEvidence(body: string, headSha = process.env.HEAD_SHA ?? ''): string[] {
  const missing: string[] = [];
  for (const { key, rule } of requirements) {
    const value = valueOf(body, key);
    if (!value) missing.push(`${key}: ${rule}`);
    else if (key === 'Verification' && !/`[^`]+`/.test(value))
      missing.push(`${key}: a claim without a command or an output line in backticks`);
    else if (value.length < 15) missing.push(`${key}: too short to show anything`);
  }
  const named = namedSha(body);
  if (named && headSha && !headSha.startsWith(named))
    missing.push(
      `Verification: names ${named} and the head is ${headSha.slice(0, 9)}, so the line is a claim about a commit that is no longer the one being merged`,
    );
  return missing;
}

function bodyFrom(): string {
  const inline = process.env.PR_BODY;
  if (inline !== undefined) return inline;
  const file = process.env.PR_BODY_FILE;
  if (!file) return '';
  try {
    return readFileSync(file, 'utf8');
  } catch {
    return '';
  }
}

function main(): number {
  const body = bodyFrom();
  if (!body.trim()) {
    console.error('pr-evidence: the pull request has no description, so it carries no evidence.');
    return 2;
  }
  const missing = missingEvidence(body);
  if (missing.length) {
    console.error('pr-evidence: this pull request is refused until the body carries:');
    for (const line of missing) console.error(` - ${line}`);
    return 1;
  }
  console.log('pr-evidence: the body carries both lines.');
  return 0;
}

if (process.argv[1]?.endsWith('pr-evidence.ts')) process.exit(main());
