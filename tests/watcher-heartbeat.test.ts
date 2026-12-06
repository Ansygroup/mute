import assert from 'node:assert/strict';
import test from 'node:test';
import { readLiveness, watcherAlert } from '../src/shared/watcher-heartbeat.ts';

const minute = 60_000;
const beat = { at: 1_000_000, pid: 42, taskId: 'task-1' };

test('a recent heartbeat means the process is alive', () => {
  assert.equal(readLiveness(beat, beat.at + minute, 5 * minute), 'alive');
});

test('a heartbeat inside twice the interval is late', () => {
  assert.equal(readLiveness(beat, beat.at + 5 * minute, 5 * minute), 'late');
  assert.equal(readLiveness(beat, beat.at + 9 * minute, 5 * minute), 'late');
});

test('a heartbeat older than twice the interval means it has stopped', () => {
  assert.equal(readLiveness(beat, beat.at + 10 * minute, 5 * minute), 'down');
  assert.equal(readLiveness(null, 0, 5 * minute), 'down');
});

test('no alert while the process is alive', () => {
  assert.equal(watcherAlert(beat, beat.at + minute, 5 * minute), null);
});

test('a late or stopped process gets one plain sentence with the age', () => {
  assert.equal(
    watcherAlert(beat, beat.at + 6 * minute, 5 * minute),
    'Mute is late: the last heartbeat was 6 minutes ago.',
  );
  assert.equal(
    watcherAlert(beat, beat.at + 30 * minute, 5 * minute),
    'Mute has stopped: the last heartbeat was 30 minutes ago.',
  );
  assert.match(watcherAlert(null, 0, 5 * minute) ?? '', /not running/);
});

test('a heartbeat expected never is refused', () => {
  assert.throws(() => readLiveness(beat, beat.at, 0), /more often than never/);
  assert.throws(() => readLiveness(beat, beat.at, -1), /more often than never/);
});
