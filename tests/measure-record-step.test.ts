import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

/*
 * The step that records a measured row in docs/measure.md failed run 48066002482 with
 * `not pushed: rebase failed: could not apply ... docs: record the measured numbers`, because
 * another run appended a row to the same table while this one was measuring. The row is a
 * convenience and the numbers are the point: the step must bring the file up to date before
 * appending, and a push that still loses must leave the numbers in the artifact instead of
 * turning the whole run red.
 */
const workflow = readFileSync(new URL('../.github/workflows/measure.yml', import.meta.url), 'utf8');
const record = workflow.slice(workflow.indexOf('- name: Record the numbers in the repo'));

test('the record step rebases onto main before it appends its row', () => {
  assert.match(record, /git fetch -q origin main/);
  assert.match(record, /git pull -q --rebase --autostash origin main/);
});

test('a row already on main is not appended twice', () => {
  assert.match(record, /grep -qF "\| \$when \|" docs\/measure\.md/);
});

test('a push that still fails leaves the numbers and warns instead of failing the run', () => {
  assert.match(record, /record-skipped\.txt/);
  assert.match(record, /::warning::/);
});
