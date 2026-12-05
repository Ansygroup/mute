import assert from 'node:assert/strict';
import test from 'node:test';
import { doctorReport, doctorSummary, nodeSatisfies, type DoctorFacts } from '../src/server/doctor.ts';

const healthy: DoctorFacts = {
  node: '24.23.0',
  nodeRequired: '24.21.0',
  platform: 'linux x64',
  version: '0.1.0',
  dataRoot: '/data',
  dataRootState: 'ok',
  database: { state: 'reachable', migrated: true },
  model: { connections: 1 },
  channels: [{ channel: 'whatsapp', connected: true }],
  disk: { freeGb: 20 },
  port: { port: 3000, free: true },
  build: { present: true },
};

test('a healthy installation passes every check', () => {
  const { checks, ok } = doctorReport(healthy);
  assert.equal(ok, true);
  assert.deepEqual(
    checks.map((check) => check.state),
    ['ok', 'ok', 'ok', 'ok', 'info', 'ok', 'ok', 'ok'],
  );
});

test('node comparison is by version, not by string', () => {
  assert.equal(nodeSatisfies('24.23.0', '24.21.0'), true);
  assert.equal(nodeSatisfies('22.23.5', '24.21.0'), false);
  assert.equal(nodeSatisfies('25.0.0', '24.21.0'), true);
  assert.equal(nodeSatisfies('24.20.9', '24.21.0'), false);
});

test('a failing node check stops the rest and names the step', () => {
  const { checks, ok } = doctorReport({ ...healthy, node: '22.23.5' });
  assert.equal(ok, false);
  assert.equal(checks.length, 1);
  assert.equal(checks[0]?.state, 'fail');
  assert.match(checks[0]?.next ?? '', /Install Node 24\.21\.0 or newer/);
});

test('a database that is not running says exactly what to run', () => {
  const { checks, ok } = doctorReport({
    ...healthy,
    database: { state: 'unreachable', reason: 'connect ECONNREFUSED' },
  });
  assert.equal(ok, false);
  const database = checks.find((check) => check.id === 'database');
  assert.equal(database?.state, 'fail');
  assert.equal(database?.next, 'Run: docker compose up -d postgres');
});

test('a missing data folder stops the report before the database', () => {
  const { checks } = doctorReport({ ...healthy, dataRootState: 'not-writable' });
  assert.deepEqual(
    checks.map((check) => check.id),
    ['node', 'data'],
  );
});

test('checks after the database still run when one of them fails', () => {
  const { checks, ok } = doctorReport({
    ...healthy,
    model: { connections: 0 },
    build: { present: false },
  });
  assert.equal(ok, false);
  assert.equal(checks.find((check) => check.id === 'port')?.state, 'ok');
  assert.equal(checks.find((check) => check.id === 'build')?.state, 'fail');
  assert.equal(checks.find((check) => check.id === 'model')?.next, 'Add one in Settings, then run: mute doctor');
});

test('the summary line carries the version, the platform and the first failure only', () => {
  const facts = { ...healthy, model: { connections: 0 }, build: { present: false } };
  const line = doctorSummary(facts, doctorReport(facts).checks);
  assert.match(line, /^mute 0\.1\.0 · linux x64 · node 24\.23\.0 · first failure: Model provider/);
  assert.ok(!line.includes('/data'));
});
