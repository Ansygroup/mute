import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import {
  capHistory,
  historyAnchorShare,
  historyWindowChars,
  historyWithGapNote,
} from '../src/shared/history-cap.ts';

/*
 * A window that keeps only the newest rows slides by a message every turn, so two consecutive
 * requests share no history at all and a provider's prefix cache starts from nothing each time.
 * Measured 2026-12-31 on a 20-turn conversation: 4 rows kept, 0 shared, 65,268 characters of
 * history re-prefilled. The anchor keeps the oldest rows, which never change, so what sits before
 * them stays cached.
 */

const row = (text: string) => ({ role: 'user', text });

test('no anchor is the window exactly as it was', () => {
  const rows = Array.from({ length: 20 }, (_, index) => row(`m${index} ${'x'.repeat(400)}`));
  const withoutAnchor = capHistory(rows, 2_000, 0);
  assert.deepEqual(
    withoutAnchor.rows,
    rows.slice(rows.length - withoutAnchor.rows.length),
    'it kept rows that are not the newest',
  );
});

test('the anchor keeps the oldest rows and the tail keeps the newest', () => {
  const rows = Array.from({ length: 40 }, (_, index) => row(`m${index} ${'x'.repeat(400)}`));
  const budget = 2_000;
  const capped = capHistory(rows, budget, Math.floor(budget * historyAnchorShare));
  assert.equal(capped.rows[0]?.text, rows[0]?.text, 'the oldest row is the anchor');
  assert.equal(capped.rows.at(-1)?.text, rows.at(-1)?.text, 'the newest row is the tail');
  assert.ok(capped.omitted > 0, 'nothing was omitted, so this proves nothing');
});

test('two consecutive turns share the anchor, which is the point', () => {
  const rows = Array.from({ length: 40 }, (_, index) => row(`m${index} ${'x'.repeat(400)}`));
  const budget = 2_000;
  const anchor = Math.floor(budget * historyAnchorShare);
  const previous = capHistory(rows, budget, anchor).rows;
  const next = capHistory([...rows, row('m40 newest')], budget, anchor).rows;
  let shared = 0;
  while (shared < previous.length && shared < next.length && previous[shared] === next[shared])
    shared++;
  assert.ok(shared > 0, 'the two requests share nothing, which is the defect this fixes');
  // At least the anchor's rows, which is what a provider's cache can keep.
  assert.ok(shared >= 2, `only ${shared} rows were shared`);
});

test('the anchor never overlaps the newest rows', () => {
  const rows = Array.from({ length: 12 }, (_, index) => row(`m${index} ${'x'.repeat(300)}`));
  const capped = capHistory(rows, 1_000, 600);
  const texts = capped.rows.map((item) => item.text);
  assert.equal(new Set(texts).size, texts.length, 'a row was kept twice');
});

test('the shared window is unchanged when the anchor is not asked for', () => {
  const rows = Array.from({ length: 3 }, (_, index) => row(`m${index}`));
  assert.deepEqual(capHistory(rows, historyWindowChars).rows, rows);
});

test('the oldest row survives a long conversation: the anchor is a prefix, not a window', () => {
  const rows = Array.from({ length: 300 }, (_, index) => row(`m${index} ${'x'.repeat(400)}`));
  const budget = 4_000;
  const capped = capHistory(rows, budget, Math.floor(budget * historyAnchorShare));
  assert.equal(capped.rows[0]?.text, rows[0]?.text, 'the first message fell out of the anchor');
  assert.equal(capped.anchor, Math.floor(Math.floor(budget * historyAnchorShare) / 406));
});

test('the gap is marked for the model, once, where it is', () => {
  const rows = Array.from({ length: 40 }, (_, index) => row(`m${index} ${'x'.repeat(400)}`));
  const budget = 2_000;
  const capped = capHistory(rows, budget, Math.floor(budget * historyAnchorShare));
  const withNote = historyWithGapNote(capped.rows, capped.omitted, capped.anchor ?? 0);
  assert.equal(withNote.length, capped.rows.length + 1);
  const note = withNote[capped.anchor ?? 0]!;
  assert.equal(note.role, 'system');
  assert.match(note.text, new RegExp(`^${capped.omitted} messages`));
  assert.match(note.text, /out of context/);
  assert.match(note.text, /as consecutive/);
});

test('no gap, no row: a conversation that fits is untouched', () => {
  const rows = [row('a'), row('b')];
  assert.deepEqual(historyWithGapNote(rows, 0, 0), rows);
  assert.deepEqual(historyWithGapNote(rows, 3, 0), rows);
});

/*
 * The cases above prove what the window does when it is given an anchor. They cannot prove the
 * turn asks for one: setting the third argument to 0 in `src/server/thread.ts` leaves every case
 * above green, which was measured on 2026-12-31 rather than assumed. So the wiring is pinned by
 * reading the file.
 *
 * What this catches: the anchor being dropped at the call site. What it does not: the anchor being
 * asked for and computed wrongly - the share itself is `historyAnchorShare`, and a case that
 * pinned its value would only restate it.
 */
test('the turn asks for the anchor, and asking is what this pin checks', async () => {
  const source = await readFile(new URL('../src/server/thread.ts', import.meta.url), 'utf8');
  assert.match(
    source,
    /capHistory\(history\.rows,\s*historyChars,\s*historyAnchorChars\(historyChars\)\)/,
    'The turn stopped asking for the anchor, so the oldest rows slide out of every request and two consecutive turns share no history. Call historyAnchorChars(historyChars) in capHistory.',
  );
});
