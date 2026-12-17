import assert from 'node:assert/strict';
import test from 'node:test';
import {
  composeWatcherPolicy,
  deadlineLine,
  deadlineWatcher,
  tableWatchers,
  visibleDeadlinesSql,
} from '../src/server/initiative-policy.ts';

// Section 7: a quiet watcher must not be able to look like a working one. Every watcher is listed as
// Live or dormant-and-why, and the deadlines initiative can see are listed with their source.

test('without a calendar the deadline watcher is dormant and says why', () => {
  const view = composeWatcherPolicy({ calendars: [], deadlines: [] });
  const deadline = view.watchers.find((watcher) => watcher.name === deadlineWatcher);
  assert.equal(deadline?.state, 'dormant');
  assert.match(String(deadline?.why), /no calendar connected/);
  assert.equal(deadline?.needs, 'a connected calendar source');
  assert.equal(view.dormant, 1);
  assert.equal(view.live, tableWatchers.length);
});

test('with a calendar it is live and nothing is listed as dormant', () => {
  const view = composeWatcherPolicy({ calendars: ['primary'], deadlines: [] });
  assert.equal(view.watchers.find((watcher) => watcher.name === deadlineWatcher)?.state, 'live');
  assert.equal(view.dormant, 0);
});

test('a blank calendar name does not count as a calendar', () => {
  const view = composeWatcherPolicy({ calendars: ['   '], deadlines: [] });
  assert.equal(view.watchers.find((watcher) => watcher.name === deadlineWatcher)?.state, 'dormant');
});

test('every watcher the layer has is listed, live or dormant', () => {
  const view = composeWatcherPolicy({ calendars: [], deadlines: [] });
  assert.deepEqual(
    view.watchers.map((watcher) => watcher.name).sort(),
    [...tableWatchers, deadlineWatcher].sort(),
  );
  for (const watcher of view.watchers) {
    if (watcher.state === 'dormant')
      assert.ok(watcher.why, `${watcher.name} is dormant without a why`);
  }
});

test('the deadline line names each deadline and where it came from', () => {
  const view = composeWatcherPolicy({
    calendars: [],
    deadlines: [
      { title: 'file the VAT return', at: '2026-12-20T09:00:00.000Z', source: 'task' },
      { title: 'renew the domain', at: '2026-12-18T09:00:00.000Z', source: 'task' },
    ],
  });
  const line = deadlineLine(view);
  assert.match(line, /renew the domain at 2026-12-18/);
  assert.match(line, /file the VAT return at 2026-12-20/);
  assert.match(line, /\(from task\)/);
  assert.ok(
    line.indexOf('renew the domain') < line.indexOf('file the VAT return'),
    'deadlines are not in time order',
  );
  assert.equal(
    deadlineLine(composeWatcherPolicy({ calendars: [], deadlines: [] })),
    'No deadline is visible to initiative right now.',
  );
});

test('the only deadline source this tree reads is an open task with a check time', () => {
  assert.match(visibleDeadlinesSql, /FROM tasks/);
  assert.match(visibleDeadlinesSql, /state = 'open'/);
  assert.match(visibleDeadlinesSql, /next_check IS NOT NULL/);
  assert.doesNotMatch(visibleDeadlinesSql, /calendar/i);
});
