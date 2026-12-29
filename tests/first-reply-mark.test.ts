import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
// @ts-expect-error plain .mjs with no declarations
import { ReplyMarks } from '../scripts/lib/reply-marks.mjs';

/*
 * The first reply is one of the numbers Mute is judged on, so these tests are about the definition
 * rather than the plumbing: which moment the number names, what it refuses to be, and the shape of
 * bug that made it wrong. Until 2026-12-29 the first-run check wrote `firstReplyMs` twice - once as
 * the poll time minus a guessed two seconds, then again as the end of polling - so the reported
 * number was when the loop stopped reading, not when the reply arrived.
 */
const feed = (samples: Array<[number, string]>, settleMs = 1000) => {
  const marks = new ReplyMarks({ settleMs });
  for (const [at, text] of samples) marks.observe(at, text);
  return marks;
};

test('the first reply is the moment it appeared, whatever the loop does afterwards', () => {
  // The bug this pins: a reply that arrives at 1800 ms and is still on the page at 9000 ms used to
  // be reported as 9000 (or as 9000 minus a guess). It is 1800, and it stays 1800.
  const marks = feed([
    [500, ''],
    [1800, 'ready'],
    [2800, 'ready'],
    [9000, 'ready'],
  ]);
  assert.equal(marks.firstReplyMs, 1800);
  assert.equal(marks.settledMs, 2800);
});

test('the first reply does not move after it is written', () => {
  const marks = new ReplyMarks({ settleMs: 1000 });
  marks.observe(1800, 'ready');
  const first = marks.firstReplyMs;
  marks.observe(2800, 'ready');
  marks.observe(3800, 'ready');
  marks.observe(4800, '');
  assert.equal(marks.firstReplyMs, first);
});

test('a reply that keeps streaming settles when it stops, not when it appeared', () => {
  const marks = feed([
    [1800, 'The answer is'],
    [1900, 'The answer is 391'],
    [2200, 'The answer is 391.'],
    [3200, 'The answer is 391.'],
    [4300, 'The answer is 391.'],
  ]);
  assert.equal(marks.firstReplyMs, 1800);
  // Unchanged from 2200, so 1000 ms of quiet is reached at 3200 - not at 1900, where the text was
  // still arriving, and not at 2200, which is when the last change landed.
  assert.equal(marks.settledMs, 3200);
});

test('a reply that appeared and never stopped changing has no settled time', () => {
  const marks = feed(
    [
      [1000, 'one'],
      [2000, 'one two'],
      [3000, 'one two three'],
      [4000, 'one two three four'],
    ],
    1000,
  );
  assert.equal(marks.firstReplyMs, 1000);
  assert.equal(marks.settledMs, null);
  assert.equal(marks.unsettled, true);
});

test('status lines and an empty page are not a reply', () => {
  const marks = feed([
    [500, ''],
    [1000, ''],
  ]);
  assert.equal(marks.firstReplyMs, null);
  assert.equal(marks.settledMs, null);
  assert.equal(marks.unsettled, false);
});

test('a reply taken off the page had not settled', () => {
  const marks = feed([
    [1800, 'ready'],
    [2800, ''],
    [3800, ''],
  ]);
  assert.equal(marks.firstReplyMs, 1800);
  assert.equal(marks.settledMs, null);
});

test('the check assigns the first reply nowhere but through the marks', () => {
  // The regression guard: the field is written by one definition, in one place. A second assignment
  // in the script is the defect this replaces, and it reads as ordinary code.
  const source = readFileSync(
    fileURLToPath(new URL('../scripts/first-run-acceptance.mjs', import.meta.url)),
    'utf8',
  );
  assert.equal(/firstReplyMs\s*=/.test(source), false);
  assert.equal(/Date\.now\(\)\s*-\s*startedAt\s*-/.test(source), false);
});
