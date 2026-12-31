import assert from 'node:assert/strict';
import { test } from 'node:test';

import { annotations, modeOf } from '../scripts/measure-annotations.mjs';

function numbers(baseline: Record<string, unknown>, measured: Record<string, unknown> = {}) {
  return { baseline, ...measured };
}

test('a passed ceiling names the value, the ceiling and the unit', () => {
  const lines = annotations(
    numbers(
      { idle_rss_kb_max: 382000, peak_rss_kb_max: 507000, idle_within: false, peak_within: false },
      { idle_rss_kb_after_5min: 402136, task_peak_rss_kb: 528400 },
    ),
    'production',
  );
  assert.equal(lines.length, 2);
  assert.equal(
    lines[0],
    '::error::measure production: idle RSS after 5 min is 402,136 KB against a ceiling of 382,000 KB, 5% over',
  );
  assert.equal(
    lines[1],
    '::error::measure production: task peak RAM is 528,400 KB against a ceiling of 507,000 KB, 4% over',
  );
});

test('a check that passed says nothing', () => {
  const lines = annotations(
    numbers(
      {
        idle_rss_kb_max: 382000,
        peak_rss_kb_max: 507000,
        ready_ms_max: 9000,
        idle_within: true,
        peak_within: true,
        ready_within: true,
        fs_event_max: 0,
        libuv_handles_max: 60,
      },
      {
        idle_rss_kb_after_5min: 308352,
        task_peak_rss_kb: 411500,
        boot_to_ready_ms: 5037,
        fs_event_at_boot: 0,
        libuv_handles_at_boot: 12,
      },
    ),
    'production',
  );
  assert.deepEqual(lines, []);
});

test('a check that could not run carries the word that says why', () => {
  const lines = annotations(
    numbers({ peak_within: 'unmeasured-quota' }, { peak_rss_kb_max: 507000 }),
    'development',
  );
  assert.deepEqual(lines, [
    '::warning::measure development: task peak RAM was not measured (unmeasured-quota); it did not pass',
  ]);
});

// The boot checks have no `_within` key, so before this they could fail the row's verdict
// Without a line anywhere on the run page: production is allowed zero file watchers.
test('file watchers over their ceiling are named without a verdict key', () => {
  const lines = annotations(
    numbers(
      { fs_event_max: 0, libuv_handles_max: 60 },
      { fs_event_at_boot: 3, libuv_handles_at_boot: 12 },
    ),
    'production',
  );
  assert.deepEqual(lines, [
    '::error::measure production: file watchers at boot is 3 watchers against a ceiling of 0 watchers',
  ]);
});

test('a numbers file is named for its mode', () => {
  assert.equal(modeOf('measure/numbers-production.json'), 'production');
  assert.equal(modeOf('measure/numbers-development.json'), 'development');
  assert.equal(modeOf('measure/numbers.json'), 'production');
});
