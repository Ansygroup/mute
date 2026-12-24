#!/usr/bin/env node
// Refuses a pull request whose body carries no evidence that the change was checked, and refuses a
// Body whose evidence does not rest on the tree this gate is about to merge.
//
// A line of prose cannot be checked. A lane measured an icon on a tree 42 commits behind, the body
// Said "applies to 83f0459", and nothing refused it because nothing compared the claim with the
// Tree. So the body carries a `receipt` block - the commit, the platform, where the numbers came
// From, and the sha256 of every file they rest on - and this gate recomputes those digests in the
// Tree it is about to merge. A moved tree refuses instead of warning, and the assumptions are
// Printed in the log so a person reading it sees what the numbers rest on.
//
// Usage:
//   PR_BODY="..." node --experimental-transform-types scripts/pr-evidence.ts
//   node --experimental-transform-types scripts/pr-evidence.ts write --files a b [--tests c]
// Exits 0 when the body carries the two lines and its receipt matches this tree, 1 when either is
// Refused, and 2 when the body is empty.

import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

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

export function missingEvidence(body: string): string[] {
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

// The platforms a receipt may name. `any` is for evidence that holds wherever the code runs, such
// As a script that reads a file and hashes it.
export const platforms = ['linux-x64', 'win32-x64', 'darwin-arm64', 'darwin-x64', 'any'] as const;

const commitPattern = /^[a-f0-9]{40}$/;
const digestPattern = /^[a-f0-9]{64}$/;
const releaseTagPattern = /^mute-v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

export interface ReceiptFile {
  path: string;
  sha256: string;
}

export interface EvidenceReceipt {
  tree: string;
  platform: string;
  evidence: { from: 'source' | 'release'; release?: string };
  files: ReceiptFile[];
  tests: string[];
  stampedBy: 'lane' | 'queue';
}

/** A receipt this gate refuses, with the reason a person can act on. */
export class ReceiptProblem extends Error {}

/** The JSON inside the body's `receipt` fence, or null when the body carries none. */
export function receiptBlock(body: string): string | null {
  const match = /```receipt\r?\n([\s\S]*?)```/.exec(body);
  return match ? match[1]!.trim() : null;
}

// A receipt names files in this repository. An absolute path or a parent directory would let it
// Hash something outside the tree it claims to describe.
function insideTree(path: string): boolean {
  if (!path || path.startsWith('/') || path.startsWith('\\') || /^[a-zA-Z]:/.test(path))
    return false;
  return !path.split(/[\\/]/).includes('..');
}

export function parseReceipt(text: string): EvidenceReceipt {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new ReceiptProblem('the `receipt` block is not JSON');
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    throw new ReceiptProblem('the `receipt` block is not an object');
  const receipt = value as Record<string, unknown>;
  if (typeof receipt.tree !== 'string' || !commitPattern.test(receipt.tree))
    throw new ReceiptProblem(
      'the receipt names no tree: `tree` is the 40-character commit the evidence was produced on',
    );
  if (
    typeof receipt.platform !== 'string' ||
    !(platforms as readonly string[]).includes(receipt.platform)
  )
    throw new ReceiptProblem(
      `the receipt names the platform "${String(receipt.platform)}"; name one of ${platforms.join(', ')}`,
    );
  const evidence = receipt.evidence;
  if (typeof evidence !== 'object' || evidence === null || Array.isArray(evidence))
    throw new ReceiptProblem(
      'the receipt does not say where the evidence came from: `evidence.from` is `source` or `release`',
    );
  const { from, release } = evidence as { from?: unknown; release?: unknown };
  if (from !== 'source' && from !== 'release')
    throw new ReceiptProblem(
      'the receipt does not say where the evidence came from: `evidence.from` is `source` or `release`',
    );
  if (from === 'release' && (typeof release !== 'string' || !releaseTagPattern.test(release)))
    throw new ReceiptProblem(
      'a receipt whose evidence came from a released build names that release, as `evidence.release` `mute-v0.10.26`',
    );
  if (from === 'source' && release !== undefined)
    throw new ReceiptProblem(
      'a receipt whose evidence came from source cannot also name a release',
    );
  const listed = receipt.files;
  if (!Array.isArray(listed) || listed.length === 0)
    throw new ReceiptProblem(
      'the receipt names no file, so nothing it says can be checked against this tree',
    );
  const files = listed.map((entry: unknown): ReceiptFile => {
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry))
      throw new ReceiptProblem('every entry in `files` is an object with `path` and `sha256`');
    const { path, sha256 } = entry as { path?: unknown; sha256?: unknown };
    if (typeof path !== 'string' || !insideTree(path))
      throw new ReceiptProblem(`"${String(path)}" is not a path inside this repository`);
    if (typeof sha256 !== 'string' || !digestPattern.test(sha256))
      throw new ReceiptProblem(`the receipt's digest for ${path} is not a sha256`);
    return { path, sha256 };
  });
  const named = receipt.tests ?? [];
  if (!Array.isArray(named))
    throw new ReceiptProblem('`tests` is a list of the test files the evidence rests on');
  const tests = named.map((entry: unknown): string => {
    if (typeof entry !== 'string' || !insideTree(entry))
      throw new ReceiptProblem(`"${String(entry)}" is not a test path inside this repository`);
    return entry;
  });
  const stampedBy = receipt.stampedBy ?? 'lane';
  if (stampedBy !== 'lane' && stampedBy !== 'queue')
    throw new ReceiptProblem('`stampedBy` is `lane`, or `queue` when the queue had to stamp it');
  return {
    tree: receipt.tree,
    platform: receipt.platform,
    evidence: from === 'release' ? { from, release: release as string } : { from },
    files,
    tests,
    stampedBy,
  };
}

/** The files of the tree a pull request merges into, read from disk at its root. */
export interface Tree {
  digest(path: string): string | null;
}

export function treeAt(root: string): Tree {
  return {
    digest(path: string): string | null {
      try {
        return createHash('sha256')
          .update(readFileSync(join(root, path)))
          .digest('hex');
      } catch {
        return null;
      }
    },
  };
}

export function assumptionsOf(receipt: EvidenceReceipt): string[] {
  const from =
    receipt.evidence.from === 'release' ? `release ${receipt.evidence.release}` : 'source';
  return [
    `tree ${receipt.tree}`,
    `platform ${receipt.platform}`,
    `evidence from ${from}`,
    `files ${receipt.files.length}`,
    `tests ${receipt.tests.length}`,
    receipt.stampedBy === 'queue'
      ? 'stamped by the queue, because the lane that measured it is gone'
      : 'stamped by the lane that measured it',
  ];
}

/**
 * Compares the receipt with the tree being merged and returns the assumptions to print. Throws a
 * ReceiptProblem on the first file the receipt does not describe, because a receipt that describes
 * another tree is the failure this gate exists for.
 */
export function checkReceipt(receipt: EvidenceReceipt, tree: Tree): string[] {
  for (const file of receipt.files) {
    const now = tree.digest(file.path);
    if (now === null)
      throw new ReceiptProblem(
        `the receipt rests on ${file.path}, and the tree this merges has no such file`,
      );
    if (now !== file.sha256)
      throw new ReceiptProblem(
        `the receipt measured ${file.path} on ${receipt.tree.slice(0, 12)} as ${file.sha256.slice(0, 12)}, and the tree this merges holds ${now.slice(0, 12)}`,
      );
  }
  for (const path of receipt.tests) {
    if (tree.digest(path) === null)
      throw new ReceiptProblem(
        `the receipt names the test ${path}, and the tree this merges has no such test`,
      );
  }
  return assumptionsOf(receipt);
}

/** Runs the tests the receipt names, and refuses the first one that fails. */
export function runTests(tests: string[], cwd: string = process.cwd()): void {
  if (!tests.length) return;
  // A child node that inherits NODE_TEST_CONTEXT believes it is already inside a test run: it says
  // `node:test run() is being called recursively within a test file. skipping running files.`,
  // Skips the files and exits 0, so a failing test would read as a pass. The gate has to clear it.
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  const run = spawnSync(process.execPath, ['--experimental-transform-types', '--test', ...tests], {
    cwd,
    encoding: 'utf8',
    env,
  });
  if (run.status === 0) return;
  const failed = /^not ok \d+ - (.+)$/m.exec(run.stdout ?? '');
  const reason = failed ? `"${failed[1]!.trim()}" failed` : `the run exited ${run.status}`;
  throw new ReceiptProblem(`the test the receipt names fails: ${reason}`);
}

export interface CheckOptions {
  runTests?: boolean;
  cwd?: string;
}

export interface Verdict {
  refusals: string[];
  assumptions: string[];
}

/** Everything this gate refuses in one body, and what the receipt says it rests on. */
export function verdict(
  body: string,
  tree: Tree = treeAt('.'),
  options: CheckOptions = {},
): Verdict {
  const refusals = missingEvidence(body);
  const assumptions: string[] = [];
  const block = receiptBlock(body);
  if (block === null) {
    refusals.push(
      'Receipt: a `receipt` code block naming the tree, the platform, where the evidence came from, and the sha256 of every file it rests on',
    );
    return { refusals, assumptions };
  }
  try {
    const receipt = parseReceipt(block);
    assumptions.push(...assumptionsOf(receipt));
    checkReceipt(receipt, tree);
    if (options.runTests) runTests(receipt.tests, options.cwd);
  } catch (error) {
    if (!(error instanceof ReceiptProblem)) throw error;
    refusals.push(`Receipt: ${error.message}`);
  }
  return { refusals, assumptions };
}

export function digestOf(path: string): string {
  try {
    return createHash('sha256').update(readFileSync(path)).digest('hex');
  } catch {
    throw new ReceiptProblem(`the file ${path} is not here, so it cannot be measured`);
  }
}

// Prints the block a lane pastes into its pull request body. It parses its own output first, so a
// Receipt that would be refused here is never printed as if it were usable.
function write(argv: string[]): number {
  const list = (name: string): string[] => {
    const index = argv.indexOf(`--${name}`);
    if (index === -1) return [];
    const values: string[] = [];
    for (
      let cursor = index + 1;
      cursor < argv.length && !argv[cursor]!.startsWith('--');
      cursor += 1
    )
      values.push(argv[cursor]!);
    return values;
  };
  const single = (name: string): string | undefined => list(name)[0];
  const files = list('files');
  if (!files.length) {
    console.error(
      'pr-evidence write: --files names the files the evidence rests on, for example --files scripts/pr-evidence.ts',
    );
    return 2;
  }
  const from = single('from') ?? 'source';
  try {
    const receipt = parseReceipt(
      JSON.stringify({
        tree:
          single('tree') ?? execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
        platform: single('platform') ?? `${process.platform}-${process.arch}`,
        evidence: from === 'release' ? { from, release: single('release') } : { from },
        files: files.map((path) => ({ path, sha256: digestOf(path) })),
        tests: list('tests'),
        stampedBy: single('stamped-by') ?? 'lane',
      }),
    );
    console.log('```receipt');
    console.log(JSON.stringify(receipt, null, 2));
    console.log('```');
    return 0;
  } catch (error) {
    if (!(error instanceof ReceiptProblem)) throw error;
    console.error(`pr-evidence write: ${error.message}`);
    return 1;
  }
}

function main(): number {
  const argv = process.argv.slice(2);
  if (argv[0] === 'write') return write(argv.slice(1));
  const body = process.env.PR_BODY ?? '';
  if (!body.trim()) {
    console.error('pr-evidence: the pull request has no description, so it carries no evidence.');
    return 2;
  }
  // Dependabot writes its own body and cannot carry a receipt. Its evidence is the lockfile diff
  // And the checks that run on it, so it is the one author this gate does not hold to one.
  if (process.env.PR_AUTHOR === 'dependabot[bot]') {
    console.log('pr-evidence: a dependency update carries no receipt; its evidence is its checks.');
    return 0;
  }
  const { refusals, assumptions } = verdict(body, treeAt('.'), {
    runTests: argv.includes('--run-tests'),
  });
  for (const line of assumptions) console.log(`pr-evidence: ${line}`);
  if (refusals.length) {
    console.error('pr-evidence: this pull request is refused until the body carries:');
    for (const line of refusals) console.error(`  - ${line}`);
    return 1;
  }
  console.log('pr-evidence: the body carries both lines and its receipt matches this tree.');
  return 0;
}

if (process.argv[1]?.endsWith('pr-evidence.ts')) process.exit(main());
