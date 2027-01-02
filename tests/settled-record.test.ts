import assert from 'node:assert/strict';
import test from 'node:test';
import { classify } from '../scripts/lib/first-run-outcome.mjs';
import { settledRecord } from '../scripts/lib/settled-record.mjs';

/*
 * Run 572 (2027-01-02) failed with "a reason this check does not name yet" while the app's own
 * startup.log, on the same launch, had the sentence for it: `The main process's timer arrived 12.8s
 * late. phase=ready stage=ready runtime=ready ... shape=clocks-agree`, written at 18:45:55.927,
 * two milliseconds after the walk gave up at .925. The check read the file before those lines
 * existed, so `classify` was given a record without them. The artifact's copy of the same file,
 * taken in the failure handler, has them.
 *
 * These tests hold the two halves: the read waits for the app's account, and the classifier given
 * that account names the block instead of saying it has no word for it.
 */
const appLines =
  "2027-01-02T18:45:55.925Z Chat window did not open: Mute's window did not finish loading.\n" +
  "2027-01-02T18:45:55.927Z The main process's timer arrived 12.8s late. phase=ready stage=ready " +
  'runtime=ready wall=12781ms mono=12780ms shape=clocks-agree\n';

test("a record that gains the app's account after the walk returns is read in full", async () => {
  const reads = ['2027-01-02T18:43:40.449Z Chat window created. ms=27059\n', appLines];
  let index = 0;
  const read = async () => reads[Math.min(index++, reads.length - 1)];
  const record = await settledRecord('/unused', { read, sleep: async () => {} });
  assert.equal(record, appLines, 'the second read, which has the app account, is what is returned');
  assert.equal(
    index,
    3,
    'one read, one that finds the app account, and one that confirms it stopped growing',
  );
});

test('a record that has already stopped growing is returned unchanged', async () => {
  let calls = 0;
  const read = async () => {
    calls += 1;
    return appLines;
  };
  const record = await settledRecord('/unused', { read, sleep: async () => {} });
  assert.equal(record, appLines);
  assert.equal(calls, 2, 'one read to compare against, one to confirm it settled');
});

test('a record that never settles is returned as it stands at the deadline', async () => {
  let calls = 0;
  const read = async () => {
    calls += 1;
    return `line ${calls}\n`;
  };
  const record = await settledRecord('/unused', {
    read,
    sleep: async () => {},
    quietMs: 100,
    deadlineMs: 300,
  });
  assert.equal(
    record,
    'line 4\n',
    'four rounds of 100 ms against a 300 ms deadline, plus the first read',
  );
  assert.equal(calls, 4);
});

test('the classifier given the app account names the block instead of saying it has no word', () => {
  const walk = { steps: [''], presses: [] };
  const message = 'Could not reach chat with no key; steps=[""] presses=[]';
  const early = classify({
    walk,
    record: '2027-01-02T18:43:40.449Z Chat window created. ms=27059\n',
    message,
  });
  const settled = classify({ walk, record: appLines, message });
  assert.doesNotMatch(early.sentence, /12\.8s/, 'the early read has no gap to name');
  assert.match(
    settled.sentence,
    /the main process blocked for 12\.8s at phase=ready/,
    'the block is named',
  );
  assert.match(
    settled.sentence,
    /pressed nothing before it stopped/,
    'and it is not tied to a press',
  );
  assert.equal(settled.facts.blockAfterReady, true);
});
