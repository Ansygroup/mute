import assert from 'node:assert/strict';
import test from 'node:test';
import {
  closeFollowUp,
  describeFollowUp,
  dueFollowUps,
  openFollowUp,
  park,
  recordStep,
  resume,
  stalledFollowUps,
  type FollowUp,
  type FollowUpStore,
} from '../src/server/follow-ups.ts';

// A follow-up is one open request Mute carries until it closes. The suite has no database, so the
// Store is a map here; what is proved is the state machine, the record of what was done, and the
// Rule that a parked request frees its slot instead of waiting in place.

function memoryStore(): FollowUpStore & { rows: Map<string, FollowUp> } {
  const rows = new Map<string, FollowUp>();
  return {
    rows,
    async insert(record) {
      rows.set(record.id, structuredClone(record));
    },
    async update(id, patch) {
      const current = rows.get(id);
      if (!current) throw new Error(`No follow-up ${id}.`);
      rows.set(id, structuredClone({ ...current, ...patch }));
    },
    async get(id) {
      const record = rows.get(id);
      return record ? structuredClone(record) : null;
    },
    async list() {
      return [...rows.values()].map((record) => structuredClone(record));
    },
  };
}

const at = (minute: number) => Date.parse('2026-12-19T04:00:00.000Z') + minute * 60_000;

const opened = async (store: FollowUpStore, now = at(0)) =>
  openFollowUp(store, {
    ownerId: 'owner-1',
    threadId: 'thread-1',
    request: 'book the dentist',
    now,
  });

test('a new follow-up is open, on Mute, with nothing done yet', async () => {
  const store = memoryStore();
  const record = await opened(store);
  assert.equal(record.state, 'open');
  assert.equal(record.whoseTurn, 'mute');
  assert.equal(record.waitingOn, null);
  assert.equal(record.attempts, 0);
  assert.deepEqual(record.steps, []);
  assert.equal(record.closedAt, null);
});

test('a step is recorded with its time and the record says what was done', async () => {
  const store = memoryStore();
  const record = await opened(store);
  const stepped = await recordStep(store, record.id, {
    text: 'called the clinic, no answer',
    now: at(5),
  });
  assert.equal(stepped.attempts, 1);
  assert.deepEqual(stepped.steps, [{ at: at(5), text: 'called the clinic, no answer' }]);
  assert.match(describeFollowUp(stepped), /last step called the clinic, no answer/);
  assert.match(describeFollowUp(stepped), /open, Mute's turn/);
});

test('a parked request says what it waits on and is not due before its check time', async () => {
  const store = memoryStore();
  const record = await opened(store);
  const parked = await park(store, record.id, {
    waitingOn: 'the clinic to call back',
    whoseTurn: 'someone-else',
    nextCheckAt: at(60),
    now: at(6),
  });
  assert.equal(parked.state, 'waiting');
  assert.equal(parked.whoseTurn, 'someone-else');
  assert.equal(parked.waitingOn, 'the clinic to call back');
  assert.deepEqual(await dueFollowUps(store, at(59)), []);
  const due = await dueFollowUps(store, at(60));
  assert.equal(due.length, 1);
  assert.equal(due[0].id, record.id);
  assert.match(describeFollowUp(parked), /waiting on the clinic to call back/);
});

test('a parked request has to say what it is waiting on', async () => {
  const store = memoryStore();
  const record = await opened(store);
  await assert.rejects(
    park(store, record.id, {
      waitingOn: '   ',
      whoseTurn: 'owner',
      nextCheckAt: at(30),
      now: at(1),
    }),
    /has to say what it is waiting on/,
  );
});

test('a blocked request is parked with the reason kept and the owner holds the turn', async () => {
  const store = memoryStore();
  const record = await opened(store);
  const blocked = await park(store, record.id, {
    waitingOn: 'the card is declined',
    whoseTurn: 'owner',
    nextCheckAt: at(120),
    now: at(2),
    state: 'blocked',
  });
  assert.equal(blocked.state, 'blocked');
  assert.equal(blocked.whoseTurn, 'owner');
  assert.match(describeFollowUp(blocked), /blocked, the owner's turn/);
});

test('resuming puts the request back on Mute and clears what it waited on', async () => {
  const store = memoryStore();
  const record = await opened(store);
  await park(store, record.id, {
    waitingOn: 'the clinic to call back',
    whoseTurn: 'someone-else',
    nextCheckAt: at(60),
    now: at(6),
  });
  const resumed = await resume(store, record.id, { now: at(70) });
  assert.equal(resumed.state, 'open');
  assert.equal(resumed.whoseTurn, 'mute');
  assert.equal(resumed.waitingOn, null);
  assert.equal(resumed.nextCheckAt, null);
});

test('closing keeps the result as the last step, and a closed follow-up is finished', async () => {
  const store = memoryStore();
  const record = await opened(store);
  await recordStep(store, record.id, { text: 'booked for Tuesday 10:00', now: at(89) });
  const closed = await closeFollowUp(store, record.id, {
    summary: 'booked for Tuesday 10:00',
    now: at(90),
    evidence: { kind: 'step', index: 0 },
  });
  assert.equal(closed.state, 'done');
  assert.equal(closed.closedAt, at(90));
  assert.equal(closed.nextCheckAt, null);
  assert.equal(closed.steps.at(-2)?.text, 'booked for Tuesday 10:00');
  assert.match(String(closed.steps.at(-1)?.text), /closed on step 0: booked for Tuesday 10:00/);
  assert.deepEqual(await dueFollowUps(store, at(1000)), []);
  await assert.rejects(
    recordStep(store, record.id, { text: 'one more thing', now: at(91) }),
    /closed/,
  );
  await assert.rejects(
    closeFollowUp(store, record.id, {
      summary: 'again',
      now: at(92),
      evidence: { kind: 'owner', text: 'yes' },
    }),
    /closed/,
  );
});

test('a close without proof is refused, and a step that was never recorded is not proof', async () => {
  const store = memoryStore();
  const record = await opened(store);
  await assert.rejects(
    closeFollowUp(store, record.id, {
      summary: 'done I think',
      now: at(30),
      evidence: { kind: 'step', index: 0 },
    }),
    /cannot be the proof/,
  );
  await assert.rejects(
    closeFollowUp(store, record.id, {
      summary: 'done I think',
      now: at(31),
      evidence: { kind: 'owner', text: '   ' },
    }),
    /has to say what the owner confirmed/,
  );
});

test('the owner saying it happened is proof, and the record keeps his words', async () => {
  const store = memoryStore();
  const record = await opened(store);
  const closed = await closeFollowUp(store, record.id, {
    summary: 'the owner says the clinic called',
    now: at(40),
    evidence: { kind: 'owner', text: 'they called me back' },
  });
  assert.equal(closed.state, 'done');
  assert.match(
    String(closed.steps.at(-1)?.text),
    /closed on the owner's word: they called me back/,
  );
});

test('a request that stopped moving is listed as stalled and is never closed by that listing', async () => {
  const store = memoryStore();
  const stale = await opened(store, at(0));
  const fresh = await opened(store, at(0));
  await park(store, stale.id, {
    waitingOn: 'the clinic to call back',
    whoseTurn: 'someone-else',
    nextCheckAt: at(60),
    now: at(0),
  });
  await recordStep(store, fresh.id, { text: 'still working on it', now: at(9_000) });
  const week = 7 * 24 * 60 * 60 * 1000;
  const stalled = await stalledFollowUps(store, at(11_000), week);
  assert.deepEqual(
    stalled.map((record) => record.id),
    [stale.id],
  );
  const after = await store.get(stale.id);
  assert.equal(after?.state, 'waiting');
  assert.equal(after?.closedAt, null);
});

test('due lists only what has come due, oldest check first', async () => {
  const store = memoryStore();
  const first = await opened(store, at(0));
  const second = await openFollowUp(store, {
    ownerId: 'owner-1',
    threadId: 'thread-2',
    request: 'renew the domain',
    now: at(1),
  });
  const later = await opened(store, at(2));
  await park(store, first.id, {
    waitingOn: 'a reply',
    whoseTurn: 'someone-else',
    nextCheckAt: at(30),
    now: at(3),
  });
  await park(store, second.id, {
    waitingOn: 'a reply',
    whoseTurn: 'someone-else',
    nextCheckAt: at(10),
    now: at(3),
  });
  await park(store, later.id, {
    waitingOn: 'a reply',
    whoseTurn: 'someone-else',
    nextCheckAt: at(20),
    now: at(3),
  });
  const due = await dueFollowUps(store, at(25));
  assert.deepEqual(
    due.map((record) => record.request),
    ['renew the domain', 'book the dentist'],
  );
});
