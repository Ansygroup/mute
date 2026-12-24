import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  digestOf,
  missingEvidence,
  parseReceipt,
  receiptBlock,
  treeAt,
  verdict,
} from '../scripts/pr-evidence.ts';

test('a body with no evidence is refused, and says which lines are missing', () => {
  const missing = missingEvidence('A skill body is scanned before install.');
  assert.equal(missing.length, 2);
  assert.match(missing[0], /^Verification: /);
  assert.match(missing[1], /^Adversarial: /);
});

test('a verification claim with no command or output line is refused', () => {
  const body = 'Verification: I ran the tests and they pass.\nAdversarial: none found this time.';
  assert.deepEqual(missingEvidence(body), [
    'Verification: a claim without a command or an output line in backticks',
  ]);
});

test('a body that shows a command and names the case passes', () => {
  const body =
    'Verification: `pnpm test tests/skill-body-scan.test.ts` printed `pass 6 / fail 0`.\n' +
    'Adversarial: a skill that calls `notion_put_page` without declaring it was refused.';
  assert.deepEqual(missingEvidence(body), []);
});

test('a bare heading is not evidence', () => {
  assert.equal(missingEvidence('Verification:\nAdversarial:').length, 2);
});

test('the refusal says the line has to start with the requirement name', () => {
  const headings =
    '## Verification\n\n`pnpm test` printed `pass 6 / fail 0`.\n\n## Adversarial\n\nnone found.';
  const missing = missingEvidence(headings);
  assert.equal(missing.length, 2);
  assert.match(missing[0], /a line starting with `Verification:`/);
  assert.match(missing[1], /a line starting with `Adversarial:`/);
});

// The receipt half. Every case below builds a real tree on disk and hashes it, so a pass is a
// Digest that was computed and each refusal is one a lane would actually meet.
async function scratch(): Promise<string> {
  return mkdtemp(join(tmpdir(), 'mute-pr-evidence-'));
}

function withReceipt(receipt: unknown): string {
  return (
    'Verification: `node --test tests/pr-evidence.test.ts` printed `pass 13 / fail 0`.\n' +
    'Adversarial: I fed the gate a receipt from a tree 42 commits behind and it refused it.\n\n' +
    '```receipt\n' +
    JSON.stringify(receipt, null, 2) +
    '\n```\n'
  );
}

const tree = 'a'.repeat(40);

function receiptFor(dir: string, path: string, extra: Record<string, unknown> = {}) {
  return {
    tree,
    platform: 'linux-x64',
    evidence: { from: 'source' },
    files: [{ path, sha256: digestOf(join(dir, path)) }],
    tests: [],
    ...extra,
  };
}

test('a receipt from the wrong tree is refused, and names both digests', async () => {
  const dir = await scratch();
  try {
    await writeFile(join(dir, 'measured.txt'), 'the tree the lane had\n');
    const receipt = receiptFor(dir, 'measured.txt');
    await writeFile(join(dir, 'measured.txt'), 'the tree being merged, forty-two commits later\n');
    const { refusals } = verdict(withReceipt(receipt), treeAt(dir));
    assert.equal(refusals.length, 1);
    assert.match(refusals[0]!, /measured\.txt/);
    assert.match(refusals[0]!, /the tree this merges holds/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('a tampered checksum is refused', async () => {
  const dir = await scratch();
  try {
    await writeFile(join(dir, 'measured.txt'), 'one line\n');
    const real = digestOf(join(dir, 'measured.txt'));
    const tampered = (real[0] === 'a' ? 'b' : 'a') + real.slice(1);
    const { refusals } = verdict(
      withReceipt({
        tree,
        platform: 'linux-x64',
        evidence: { from: 'source' },
        files: [{ path: 'measured.txt', sha256: tampered }],
        tests: [],
      }),
      treeAt(dir),
    );
    assert.equal(refusals.length, 1);
    assert.match(refusals[0]!, /measured\.txt/);
    assert.match(refusals[0]!, /the tree this merges holds/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('a patch whose own test fails is refused when the gate runs it', async () => {
  const dir = await scratch();
  try {
    await writeFile(join(dir, 'measured.txt'), 'one line\n');
    await writeFile(
      join(dir, 'sample.test.ts'),
      "import assert from 'node:assert/strict';\n" +
        "import test from 'node:test';\n\n" +
        "test('the patch is right', () => {\n  assert.equal(1, 2);\n});\n",
    );
    const receipt = receiptFor(dir, 'measured.txt', { tests: ['sample.test.ts'] });
    const { refusals } = verdict(withReceipt(receipt), treeAt(dir), { runTests: true, cwd: dir });
    assert.equal(refusals.length, 1);
    assert.match(refusals[0]!, /the test the receipt names fails/);
    assert.match(refusals[0]!, /the patch is right/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('a receipt that names no file is refused, because it proves nothing', () => {
  assert.throws(
    () =>
      parseReceipt(
        JSON.stringify({ tree, platform: 'linux-x64', evidence: { from: 'source' }, files: [] }),
      ),
    /names no file/,
  );
});

test('a receipt that reaches outside the tree is refused', () => {
  assert.throws(
    () =>
      parseReceipt(
        JSON.stringify({
          tree,
          platform: 'linux-x64',
          evidence: { from: 'source' },
          files: [{ path: '../outside.txt', sha256: 'b'.repeat(64) }],
        }),
      ),
    /not a path inside this repository/,
  );
});

test('a release claim with no release named is refused, and a source claim cannot name one', () => {
  const files = [{ path: 'a.txt', sha256: 'c'.repeat(64) }];
  assert.throws(
    () =>
      parseReceipt(
        JSON.stringify({ tree, platform: 'linux-x64', evidence: { from: 'release' }, files }),
      ),
    /names that release/,
  );
  assert.throws(
    () =>
      parseReceipt(
        JSON.stringify({
          tree,
          platform: 'linux-x64',
          evidence: { from: 'source', release: 'mute-v0.10.26' },
          files,
        }),
      ),
    /cannot also name a release/,
  );
});

test('a body with the two lines and no receipt is refused', () => {
  const body =
    'Verification: `node --test` printed `pass 6 / fail 0`.\nAdversarial: none found; I tried a stale tree.';
  const { refusals } = verdict(body);
  assert.equal(refusals.length, 1);
  assert.match(refusals[0]!, /^Receipt: a `receipt` code block/);
});

test('a receipt whose digests match the tree passes, and says what it rests on', async () => {
  const dir = await scratch();
  try {
    await writeFile(join(dir, 'measured.txt'), 'one line\n');
    const { refusals, assumptions } = verdict(
      withReceipt(receiptFor(dir, 'measured.txt')),
      treeAt(dir),
    );
    assert.deepEqual(refusals, []);
    assert.deepEqual(assumptions, [
      `tree ${tree}`,
      'platform linux-x64',
      'evidence from source',
      'files 1',
      'tests 0',
      'stamped by the lane that measured it',
    ]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('a receipt the queue stamped says so in the log', async () => {
  const dir = await scratch();
  try {
    await writeFile(join(dir, 'measured.txt'), 'one line\n');
    const receipt = receiptFor(dir, 'measured.txt', { stampedBy: 'queue' });
    const { refusals, assumptions } = verdict(withReceipt(receipt), treeAt(dir));
    assert.deepEqual(refusals, []);
    assert.equal(
      assumptions.at(-1),
      'stamped by the queue, because the lane that measured it is gone',
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('a stampedBy value that is neither the lane nor the queue is refused', () => {
  assert.throws(
    () =>
      parseReceipt(
        JSON.stringify({
          tree,
          platform: 'linux-x64',
          evidence: { from: 'source' },
          files: [{ path: 'a.txt', sha256: 'c'.repeat(64) }],
          stampedBy: 'someone',
        }),
      ),
    /`stampedBy` is `lane`/,
  );
});

test('the block the writer prints is the block the gate reads', async () => {
  const dir = await scratch();
  try {
    await writeFile(join(dir, 'measured.txt'), 'one line\n');
    const printed = withReceipt(receiptFor(dir, 'measured.txt'));
    assert.match(receiptBlock(printed) ?? '', /"platform": "linux-x64"/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
