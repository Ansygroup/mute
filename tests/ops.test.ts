import assert from 'node:assert/strict';
import test from 'node:test';
import {
  alertsFrom,
  allocateCost,
  backupPlan,
  forecast,
  rollupStatus,
  type AlertRule,
  type ServiceCheck,
} from '../src/shared/ops.ts';

// The operations planning math.
// A rollup from caller-supplied checks, alerts from rules, a backup schedule, cost in cents.
// A forecast comes out marked estimated.
// Nothing here probes a service, sends an alert or moves money.

const checks: ServiceCheck[] = [
  { name: 'api', status: 'up', latencyMs: 120, source: 'https://status.example.invalid' },
  { name: 'db', status: 'degraded', latencyMs: 900, source: 'probe from the box, 04:20' },
  { name: 'worker', status: 'up', latencyMs: 40, source: 'https://status.example.invalid' },
];

const rules: AlertRule[] = [
  { service: 'db', when: 'degraded', minMinutes: 5, channel: 'owner' },
  { service: 'api', when: 'down', minMinutes: 2, channel: 'owner' },
  { service: 'worker', when: 'down', minMinutes: 10, channel: 'owner' },
];

test('a rollup counts the checks, names the slowest and takes the worst status', () => {
  const rollup = rollupStatus(checks);
  assert.equal(rollup.overall, 'degraded');
  assert.deepEqual(rollup.counts, { up: 2, degraded: 1, down: 0 });
  assert.deepEqual(rollup.slowest, { name: 'db', latencyMs: 900 });
  assert.equal(rollup.sources.length, 2);
  assert.equal(rollupStatus([]).overall, 'unknown');
  assert.equal(
    rollupStatus([...checks, { name: 'cdn', status: 'down', source: 'probe' }]).overall,
    'down',
  );
});

test('a check without a source and a service checked twice are refused', () => {
  assert.throws(
    () => rollupStatus([{ name: 'api', status: 'up', source: ' ' }]),
    /page or probe it came from/,
  );
  assert.throws(() => rollupStatus([...checks, checks[0]]), /once per rollup/);
  assert.throws(() => rollupStatus([{ name: ' ', status: 'up', source: 'probe' }]), /service name/);
});

test('alerts come only from a rule that matches, pages before notices, and quote the source', () => {
  const alerts = alertsFrom({ checks, rules });
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].service, 'db');
  assert.equal(alerts[0].severity, 'notice');
  assert.equal(alerts[0].channel, 'owner');
  assert.ok(alerts[0].message.includes('probe from the box, 04:20'));
  const both = alertsFrom({
    checks: [{ name: 'api', status: 'down', source: 'probe' }, checks[1], checks[2]],
    rules,
  });
  assert.deepEqual(
    both.map((alert) => alert.severity),
    ['page', 'notice'],
  );
  assert.throws(
    () => alertsFrom({ checks, rules: [{ ...rules[0], minMinutes: 0 }] }),
    /at least one minute/,
  );
  assert.throws(() => alertsFrom({ checks, rules: [{ ...rules[0], channel: ' ' }] }), /channel/);
});

test('a backup plan keeps a copy count and refuses a single copy', () => {
  const plan = backupPlan({
    targets: [{ name: 'postgres', source: 'object store' }],
    intervalHours: 6,
    retentionDays: 7,
    restoreTestEveryDays: 7,
  });
  assert.equal(plan.length, 1);
  assert.equal(plan[0].copiesKept, 28);
  assert.equal(plan[0].everyHours, 6);
  assert.throws(
    () =>
      backupPlan({
        targets: [{ name: 'postgres', source: 'object store' }],
        intervalHours: 24,
        retentionDays: 1,
        restoreTestEveryDays: 1,
      }),
    /fewer than two copies/,
  );
  assert.throws(
    () =>
      backupPlan({
        targets: [{ name: 'postgres', source: 'object store' }],
        intervalHours: 6,
        retentionDays: 7,
        restoreTestEveryDays: 30,
      }),
    /less frequent than retention/,
  );
  assert.throws(
    () => backupPlan({ targets: [], intervalHours: 6, retentionDays: 7, restoreTestEveryDays: 7 }),
    /at least one target/,
  );
});

test('cost allocation lands exactly on the total in cents', () => {
  const split = allocateCost({
    totalUsd: 100,
    shares: [
      { owner: 'a', share: 1 / 3 },
      { owner: 'b', share: 1 / 3 },
      { owner: 'c', share: 1 / 3 },
    ],
  });
  assert.equal(
    split.reduce((total, line) => total + line.usd, 0),
    100,
  );
  assert.deepEqual(
    split.map((line) => line.usd),
    [33.34, 33.33, 33.33],
  );
  assert.throws(
    () => allocateCost({ totalUsd: 100, shares: [{ owner: 'a', share: 0.5 }] }),
    /add up to 1/,
  );
  assert.throws(
    () => allocateCost({ totalUsd: 0, shares: [{ owner: 'a', share: 1 }] }),
    /above zero/,
  );
  assert.throws(
    () =>
      allocateCost({
        totalUsd: 10,
        shares: [
          { owner: 'a', share: 1.2 },
          { owner: 'b', share: -0.2 },
        ],
      }),
    /cannot be negative/,
  );
});

test('a forecast is a straight line marked estimated and needs three points', () => {
  const projection = forecast({ history: [10, 20, 30], horizonDays: 1, source: 'daily usage' });
  assert.equal(projection.slopePerDay, 10);
  assert.equal(projection.next, 40);
  assert.equal(projection.estimated, true);
  assert.ok(projection.note.includes('not a promise'));
  assert.throws(
    () => forecast({ history: [1, 2], horizonDays: 1, source: 'daily usage' }),
    /three points/,
  );
  assert.throws(
    () => forecast({ history: [1, 2, 3], horizonDays: 1, source: ' ' }),
    /source its history/,
  );
  assert.throws(
    () => forecast({ history: [1, 2, 3], horizonDays: 0, source: 'daily usage' }),
    /whole number of days/,
  );
});
