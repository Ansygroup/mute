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

/*
 * The body is read as a sequence of two things: a fenced block, and a plain line. The fence is kept
 * as a block instead of being deleted, so a requirement can read a block that sits directly under
 * it. An example inside a fence still cannot pass for evidence on its own: a fence is only ever read
 * as the value of the heading directly above it, and the pull request template puts its example
 * under a sentence rather than under a heading.
 *
 * A fence that is never closed swallows the rest of the body, as it does in every renderer, so
 * nothing below it is read.
 */
type Block = { kind: 'fence'; lines: string[] } | { kind: 'line'; text: string };

function blocks(body: string): Block[] {
  const kept: Block[] = [];
  let fence: string | null = null;
  let inside: string[] = [];
  for (const line of body.split('\n')) {
    const marker = /^\s*(```+|~~~+)/.exec(line);
    if (marker) {
      const token = marker[1][0];
      if (fence === null) {
        fence = token;
        inside = [];
        continue;
      }
      if (fence === token) {
        kept.push({ kind: 'fence', lines: inside });
        fence = null;
        inside = [];
        continue;
      }
    }
    if (fence === null) kept.push({ kind: 'line', text: line });
    else inside.push(line);
  }
  return kept;
}

const textOf = (block: Block): string | null => (block.kind === 'line' ? block.text : null);

/*
 * The requirement name may be dressed as markdown, because a heading is how a person writes a
 * section and `## Verification:` is the same evidence as `Verification:`.
 *
 * It used to have to start at the beginning of the line, so a body whose evidence was under a
 * heading was refused for its punctuation. The refusal read as missing evidence, which teaches the
 * author that the gate is wrong - and a gate people route around is worse than no gate. What is
 * being asked for is the evidence, not the typography.
 *
 * A bullet is still not a heading and is still refused: a list item is a claim about what was done,
 * and the template does not put these lines in one.
 *
 * Every space is `[^\S\n]` and not `\s`, because `\s` matches a newline: with `\s` and the `m` flag,
 * a bare `Verification:` followed by a blank line and an indented command captured the command as
 * the value, so the body was judged on a line its author had not written there.
 */
const decoration = String.raw`[^\S\n]*(?:#{1,6}[^\S\n]+)?(?:\*\*|__)?`;
const punctuation = String.raw`(?:\*\*|__)?[^\S\n]*:[^\S\n]*(?:\*\*)?[^\S\n]*`;

// The value written on the heading line itself, `''` when the heading carries nothing, and `null`
// when this line is not a heading for this requirement at all.
function inlineValue(line: string, key: string): string | null {
  const match = new RegExp(`^${decoration}${key}${punctuation}(.*)$`, 'i').exec(line);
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

// A line that starts a block of its own: a markdown heading, or another requirement. A block below
// belongs to the heading directly above it, and to no earlier one.
function isHeading(line: string): boolean {
  if (/^[^\S\n]*#{1,6}[^\S\n]/.test(line)) return true;
  return requirements.some(({ key }) => inlineValue(line, key) !== null);
}

// The block that belongs to a bare heading: the fence or the run of plain lines directly below it,
// once the blank lines between them are skipped. A heading below belongs to itself, so the heading
// above it gets nothing rather than someone else's block.
function blockBelow(list: Block[], from: number): string {
  let i = from;
  while (i < list.length) {
    const text = textOf(list[i]);
    if (text === null || text.trim() !== '') break;
    i += 1;
  }
  if (i >= list.length) return '';
  const first = list[i];
  if (first.kind === 'fence') return first.lines.join('\n').trim();
  const run: string[] = [];
  for (; i < list.length; i += 1) {
    const text = textOf(list[i]);
    if (text === null || text.trim() === '' || isHeading(text)) break;
    run.push(text.trim());
  }
  return run.join('\n').trim();
}

/*
 * Three line-shapes are read, and nothing else:
 *
 *   1. a heading line that carries the value after its colon;
 *   2. a heading line with nothing after the colon and a block directly below it - a fence, or the
 *      run of plain lines under it - which is the value;
 *   3. a heading line with nothing after it and no block of its own under it, which is refused for
 *      being empty rather than for being absent, because those are two different mistakes.
 */
function read(body: string, key: string): { found: boolean; value: string } {
  const list = blocks(body);
  for (let i = 0; i < list.length; i += 1) {
    const text = textOf(list[i]);
    if (text === null) continue;
    const inline = inlineValue(text, key);
    if (inline === null) continue;
    return { found: true, value: inline || blockBelow(list, i + 1) };
  }
  return { found: false, value: '' };
}

export function missingEvidence(text: string, headSha = process.env.HEAD_SHA ?? ''): string[] {
  const missing: string[] = [];
  for (const { key, rule } of requirements) {
    const { found, value } = read(text, key);
    if (!found) missing.push(`${key}: ${rule}`);
    else if (!value) missing.push(`${key}: the line is there but empty, so it shows nothing`);
    else if (key === 'Verification' && !/`[^`]+`/.test(value))
      missing.push(`${key}: a claim without a command or an output line in backticks`);
    else if (value.length < 15) missing.push(`${key}: too short to show anything`);
  }
  const named = namedSha(text);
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
    /*
     * Say what it wants and where it looked. A refusal that reads as "you did not show evidence"
     * sends the author looking for a check they already ran; this one sends them to the line.
     */
    console.error(
      'pr-evidence: this pull request is refused until the body carries the lines below.',
    );
    console.error(
      'A heading counts: `Verification: ...`, `## Verification: ...` and `**Verification:** ...` are all read,',
    );
    console.error(
      'and so is a heading with the command or the case on the lines directly under it.',
    );
    console.error(
      'They are read outside fenced code blocks only, so an example inside ``` is not evidence.',
    );
    console.error('Missing:');
    for (const line of missing) console.error(`  - ${line}`);
    return 1;
  }
  console.log('pr-evidence: the body carries both lines.');
  return 0;
}

if (process.argv[1]?.endsWith('pr-evidence.ts')) process.exit(main());
