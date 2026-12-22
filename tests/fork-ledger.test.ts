import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { test } from 'node:test';
import { classify, totals, byDirectory } from '../scripts/fork-ledger.mjs';

/*
 * The fork ledger is the number every later phase is measured against, so its split is asserted on a
 * fixture rather than eyeballed on the real tree. The fixture is three files that exist at the fork
 * point (one edited since, two identical), two files we added, and one file we deleted.
 */
const fixture = {
    forkFiles: ['src/server/a.ts', 'src/web/b.tsx', 'docs/c.md', 'gone/d.ts'],
    refFiles: ['src/server/a.ts', 'src/web/b.tsx', 'docs/c.md', 'src/runtime/e.ts', 'tests/f.test.ts'],
    changed: ['src/server/a.ts', 'src/runtime/e.ts'],
};

test('the split counts new, edited and identical files against the fork point', () => {
    const split = classify(fixture);
    assert.deepEqual(split.new.sort(), ['src/runtime/e.ts', 'tests/f.test.ts']);
    assert.deepEqual(split.edited, ['src/server/a.ts']);
    assert.deepEqual(split.identical.sort(), ['docs/c.md', 'src/web/b.tsx']);
    assert.deepEqual(split.deleted, ['gone/d.ts']);
});

test('a file we added is ours even when its content matches nothing upstream', () => {
    const split = classify(fixture);
    assert.equal(split.new.includes('src/runtime/e.ts'), true);
    assert.equal(split.edited.includes('src/runtime/e.ts'), false);
});

test('the totals carry both bases and the tail between them', () => {
    const total = totals(classify(fixture));
    assert.equal(total.new, 2);
    assert.equal(total.edited, 1);
    assert.equal(total.identical, 2);
    assert.equal(total.deleted, 1);
    assert.equal(total.census, 3);
    assert.equal(total.codePath, 2);
    assert.equal(total.tail, 1);
});

test('the code-path basis drops the directories the plan calls not-code', () => {
    const rows = byDirectory(classify(fixture));
    const docs = rows.find((row) => row.directory === 'docs');
    const server = rows.find((row) => row.directory === 'src/server');
    assert.equal(docs?.codePath, false);
    assert.equal(server?.codePath, true);
});

test('the command prints both bases for this repository, or fails rather than printing zero', () => {
    let out: string;
    try {
        out = execFileSync('node', ['scripts/fork-ledger.mjs', '--json'], { encoding: 'utf8' });
    } catch (error) {
        const failure = error as { status?: number; stderr?: string };
        assert.equal(failure.status, 2, 'a missing fork point must exit 2, not count something else');
        assert.match(String(failure.stderr), /upstream-fork-point/);
        return;
    }
    const result = JSON.parse(out) as { totals: { census: number; codePath: number; tail: number } };
    assert.ok(result.totals.census > 0, 'the census counts the tree it read');
    assert.equal(result.totals.tail, result.totals.census - result.totals.codePath);
});
