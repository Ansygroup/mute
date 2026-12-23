import assert from 'node:assert/strict';
import test from 'node:test';
import { turnInFlight } from '../src/frame/turn.ts';

test('a turn that is being worked on is in flight', () => {
  assert.deepEqual(turnInFlight([{ id: 't1', status: 'running' }]), {
    id: 't1',
    status: 'running',
  });
  assert.deepEqual(turnInFlight([{ id: 't2', status: 'queued' }]), { id: 't2', status: 'queued' });
});

test('a turn waiting on the owner is not work happening', () => {
  assert.equal(turnInFlight([{ id: 't3', status: 'waiting' }]), null);
  assert.equal(turnInFlight([{ id: 't4', status: 'succeeded' }]), null);
  assert.equal(turnInFlight([{ id: 't5', status: 'failed' }]), null);
});

test('the newest turn in flight is the one a stop would stop', () => {
  assert.deepEqual(
    turnInFlight([
      { id: 't6', status: 'succeeded' },
      { id: 't7', status: 'running' },
      { id: 't8', status: 'running' },
    ]),
    { id: 't7', status: 'running' },
  );
});

test('nothing readable is no turn', () => {
  assert.equal(turnInFlight(undefined), null);
  assert.equal(turnInFlight(null), null);
  assert.equal(turnInFlight([]), null);
  assert.equal(turnInFlight([null, 7, 'running']), null);
  assert.equal(turnInFlight([{ status: 'running' }]), null);
});
