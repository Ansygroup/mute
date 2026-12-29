import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import {
  checkoutAt,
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
    'Verification: `node --test tests/pr-evidence.test.ts` printed `pass 18 / fail 0`.\n' +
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
    ]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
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

// The tree half. These run against a real repository, because the question is what git says about
// A commit, and a stub that answers it would prove nothing about the answer the gate gets.
interface Repository {
  dir: string;
  first: string;
  head: string;
  aside: string;
}

async function repository(files: Record<string, string> = {}): Promise<Repository> {
  const dir = await mkdtemp(join(tmpdir(), 'mute-pr-evidence-git-'));
  const git = (...args: string[]) =>
    execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: 'pipe' }).trim();
  git('init', '-q', '-b', 'main');
  git('config', 'user.email', 'gate@example.invalid');
  git('config', 'user.name', 'gate');
  for (const [name, content] of Object.entries(files)) {
    await mkdir(dirname(join(dir, name)), { recursive: true });
    await writeFile(join(dir, name), content);
  }
  await writeFile(join(dir, 'measured.txt'), 'the tree the lane had\n');
  git('add', '-A');
  git('commit', '-q', '-m', 'first');
  const first = git('rev-parse', 'HEAD');
  await writeFile(join(dir, 'measured.txt'), 'the tree with the change in it\n');
  git('add', '-A');
  git('commit', '-q', '-m', 'second');
  const head = git('rev-parse', 'HEAD');
  git('checkout', '-q', '-b', 'aside', first);
  await writeFile(join(dir, 'aside.txt'), 'work on another line\n');
  git('add', '-A');
  git('commit', '-q', '-m', 'aside');
  const aside = git('rev-parse', 'HEAD');
  git('checkout', '-q', 'main');
  return { dir, first, head, aside };
}

test('a receipt from a commit that is not in this history is refused, with both commits', async () => {
  const repo = await repository();
  try {
    const receipt = receiptFor(repo.dir, 'measured.txt', { tree: repo.aside });
    const { refusals } = verdict(withReceipt(receipt), treeAt(repo.dir), {
      history: checkoutAt(repo.dir),
    });
    assert.equal(refusals.length, 1);
    assert.match(refusals[0]!, new RegExp(`${repo.aside}.*not in the history of ${repo.head}`));
  } finally {
    await rm(repo.dir, { recursive: true, force: true });
  }
});

test('a receipt whose tree is all zeros is refused, even when its digests are right', async () => {
  const repo = await repository();
  try {
    const receipt = receiptFor(repo.dir, 'measured.txt', { tree: '0'.repeat(40) });
    const { refusals } = verdict(withReceipt(receipt), treeAt(repo.dir), {
      history: checkoutAt(repo.dir),
    });
    assert.equal(refusals.length, 1);
    assert.match(refusals[0]!, /cannot find that commit in the history of/);
  } finally {
    await rm(repo.dir, { recursive: true, force: true });
  }
});

test('a receipt measured on a commit in this history passes', async () => {
  const repo = await repository();
  try {
    // The file the evidence rests on is the one the second commit changed, and the receipt names
    // The first commit: the tree is in this history, and the digests are the tree being merged.
    const receipt = receiptFor(repo.dir, 'measured.txt', { tree: repo.first });
    const { refusals, assumptions } = verdict(withReceipt(receipt), treeAt(repo.dir), {
      history: checkoutAt(repo.dir),
    });
    assert.deepEqual(refusals, []);
    assert.equal(assumptions[0], `tree ${repo.first}`);
  } finally {
    await rm(repo.dir, { recursive: true, force: true });
  }
});

test('a base that predates the receipt exempts the pull request, and a base that has it does not', async () => {
  const before = await repository();
  const after = await repository({
    'scripts/pr-evidence.ts': 'export function receiptBlock() {}\n',
  });
  try {
    assert.equal(checkoutAt(before.dir).baseHasReceipt(), false);
    assert.equal(checkoutAt(after.dir).baseHasReceipt(), true);
    const body =
      'Verification: `node --test` printed `pass 6 / fail 0`.\nAdversarial: none found; a stale receipt was refused.';
    const exempt = verdict(body, treeAt(before.dir), { receiptRequired: false });
    assert.deepEqual(exempt.refusals, []);
    assert.equal(
      exempt.assumptions.at(-1),
      'this pull request merges onto a tree that predates the receipt',
    );
    const required = verdict(body, treeAt(after.dir), { receiptRequired: true });
    assert.equal(required.refusals.length, 1);
  } finally {
    await rm(before.dir, { recursive: true, force: true });
    await rm(after.dir, { recursive: true, force: true });
  }
});
