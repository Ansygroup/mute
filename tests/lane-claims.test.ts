import assert from 'node:assert/strict';
import test from 'node:test';
import { createLanes, LaneClaimRefused } from '../src/server/lanes.ts';

// Two lanes on the same files is the failure the collaboration protocol calls a claim conflict, and
// the lane has to refuse it before it starts rather than after: a lane that starts, takes a slot and
// then finds the work belongs to someone else has already spent the slot and the wait.
//
// The proof that it refuses before it starts is the pool below. Any use of it throws, so a refusal
// that still touches the database fails the test instead of passing quietly.

const untouched = new Proxy(
  {},
  {
    get() {
      throw new Error('the lane touched the database');
    },
  },
) as never;

const first = { project: 'mute', agentId: 'lane-a', resources: ['src/server/*'] };
const second = { project: 'mute', agentId: 'lane-b', resources: ['src/server/lanes.ts'] };

test('a lane whose resources another live claim covers is refused before it starts', async () => {
  const lanes = createLanes(untouched, 'owner');
  lanes.declareClaim(first);
  await assert.rejects(
    lanes.tryAcquire('model', 'lane-b', 'owner', undefined, second),
    (error: unknown) => {
      assert.ok(error instanceof LaneClaimRefused);
      assert.equal(error.heldBy.agentId, 'lane-a');
      assert.match(error.message, /lane-a already holds src\/server\/\* in mute/);
      return true;
    },
  );
  // The refused lane left nothing behind: the claim list is still the one lane that held the work.
  assert.deepEqual(
    lanes.activeClaims().map((claim) => claim.agentId),
    ['lane-a'],
  );
});

test('the queue refuses too, before it listens or waits for a slot', async () => {
  const lanes = createLanes(untouched, 'owner');
  lanes.declareClaim(first);
  await assert.rejects(
    lanes.acquire('model', 'lane-b', undefined, 'owner', second),
    (error: unknown) => error instanceof LaneClaimRefused,
  );
});

test('a claim in another project, or over other files, is not a conflict', () => {
  const lanes = createLanes(untouched, 'owner');
  lanes.declareClaim(first);
  assert.doesNotThrow(() =>
    lanes.declareClaim({ project: 'other', agentId: 'lane-b', resources: ['src/server/lanes.ts'] }),
  );
  assert.doesNotThrow(() =>
    lanes.declareClaim({ project: 'mute', agentId: 'lane-c', resources: ['tests/*'] }),
  );
  assert.throws(
    () => lanes.declareClaim({ project: 'mute', agentId: 'lane-d', resources: ['src/server/*'] }),
    LaneClaimRefused,
  );
});

test('an exact path and a glob conflict in either direction', () => {
  const lanes = createLanes(untouched, 'owner');
  lanes.declareClaim({ project: 'mute', agentId: 'lane-a', resources: ['src/server/lanes.ts'] });
  assert.throws(() => lanes.declareClaim(second), LaneClaimRefused);
  assert.throws(
    () => lanes.declareClaim({ project: 'mute', agentId: 'lane-b', resources: ['src/server/*'] }),
    LaneClaimRefused,
  );
});

test('a claim is the kernel’s Claim, and it stops holding once its lease is over', async () => {
  const lanes = createLanes(untouched, 'owner', { leaseMs: 5 });
  const claim = lanes.declareClaim(first);
  assert.deepEqual(Object.keys(claim).sort(), ['agentId', 'expiresAt', 'project', 'resources']);
  assert.equal(claim.project, 'mute');
  assert.ok(claim.expiresAt > Date.now() - 1000);
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual(lanes.activeClaims(), []);
  assert.doesNotThrow(() => lanes.declareClaim(second));
});

test('releasing a claim frees the work for the next lane', () => {
  const lanes = createLanes(untouched, 'owner');
  lanes.declareClaim(first);
  lanes.releaseClaim(first);
  assert.deepEqual(lanes.activeClaims(), []);
  assert.doesNotThrow(() => lanes.declareClaim(second));
});
