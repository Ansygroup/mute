#!/usr/bin/env node
// Refuses a pull request whose body carries no evidence that the change was checked.
// A gate is only real when it refuses a case that skipped it, so this runs in CI on every
// Pull request and fails with the two lines the body is missing.
// Usage: PR_BODY="..." node --experimental-transform-types scripts/pr-evidence.ts
// Exits 0 when the body carries both lines, 1 when one is missing, and 2 when the body is empty.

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
//
// A fenced block is an example, not evidence. The pull request template shows the two lines inside
// a fence, so reading them as evidence would make an untouched template pass the gate it describes.
function withoutFencedBlocks(body: string): string {
  const kept: string[] = [];
  let fence: string | null = null;
  for (const line of body.split('\n')) {
    const marker = /^\s*(```+|~~~+)/.exec(line);
    if (marker) {
      const token = marker[1][0];
      if (fence === null) {
        fence = token;
        continue;
      }
      if (fence === token) {
        fence = null;
        continue;
      }
    }
    if (fence === null) kept.push(line);
  }
  return kept.join('\n');
}

function valueOf(body: string, key: string): string | null {
  const match = new RegExp(`^\\s*${key}\\s*:\\s*(.+)$`, 'im').exec(body);
  return match ? match[1].trim() : null;
}

export function missingEvidence(text: string): string[] {
  const body = withoutFencedBlocks(text);
  const missing: string[] = [];
  for (const { key, rule } of requirements) {
    const value = valueOf(body, key);
    if (!value) missing.push(`${key}: ${rule}`);
    else if (key === 'Verification' && !/`[^`]+`/.test(value))
      missing.push(`${key}: a claim without a command or an output line in backticks`);
    else if (value.length < 15) missing.push(`${key}: too short to show anything`);
  }
  return missing;
}

function main(): number {
  const body = process.env.PR_BODY ?? '';
  if (!body.trim()) {
    console.error('pr-evidence: the pull request has no description, so it carries no evidence.');
    return 2;
  }
  const missing = missingEvidence(body);
  if (missing.length) {
    console.error('pr-evidence: this pull request is refused until the body carries:');
    for (const line of missing) console.error(`  - ${line}`);
    return 1;
  }
  console.log('pr-evidence: the body carries both lines.');
  return 0;
}

if (process.argv[1]?.endsWith('pr-evidence.ts')) process.exit(main());
