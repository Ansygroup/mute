import assert from 'node:assert/strict';
import test from 'node:test';
import { HISTORY_CHARS, capHistory } from '../src/shared/history-cap.ts';

const row = (role: string, chars: number) => ({ role, text: 'x'.repeat(chars) });

test('a short conversation is carried whole', () => {
  const rows = [row('user', 100), row('assistant', 100), row('user', 50)];
  const capped = capHistory(rows);
  assert.equal(capped.rows.length, 3);
  assert.equal(capped.omitted, 0);
});

test('an empty conversation stays empty', () => {
  assert.deepEqual(capHistory([]), { rows: [], omitted: 0 });
});

test('the oldest messages go first', () => {
  const rows = [row('user', 9_000), row('assistant', 9_000), row('user', 9_000)];
  const capped = capHistory(rows, 10_000);
  assert.equal(capped.rows.length, 1);
  assert.equal(capped.rows[0], rows[2]);
  assert.equal(capped.omitted, 2);
});

test('what is kept stays in its original order', () => {
  const rows = [row('user', 4_000), row('assistant', 4_000), row('user', 4_000)];
  const capped = capHistory(rows, 10_000);
  assert.deepEqual(capped.rows, rows.slice(1));
});

test('the newest message is kept even when it alone is over the budget', () => {
  const rows = [row('user', 100), row('assistant', HISTORY_CHARS * 2)];
  const capped = capHistory(rows);
  assert.equal(capped.rows.length, 1);
  assert.equal(capped.rows[0], rows[1]);
});

test('the largest window seen in the real traces comes under the cap', () => {
  // 24 messages, 51,099 characters: the session that died on a 413.
  const rows = Array.from({ length: 24 }, (_, index) =>
    row(index % 2 ? 'assistant' : 'user', 2_129),
  );
  const total = rows.reduce((sum, item) => sum + JSON.stringify(item).length, 0);
  assert.ok(total > 50_000);
  const capped = capHistory(rows);
  const kept = capped.rows.reduce((sum, item) => sum + JSON.stringify(item).length, 0);
  assert.ok(kept <= HISTORY_CHARS, `kept ${kept}`);
  assert.equal(capped.rows.at(-1), rows.at(-1));
  assert.ok(capped.omitted > 0);
});
