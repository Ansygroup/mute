import assert from 'node:assert/strict';
import test from 'node:test';
import { turnVerdict, type TurnStep } from '../src/shared/turn-verdict.ts';
import { finishTurn } from '../src/server/thread.ts';

/*
 * One test per shape that happened on 2026-12-25. Each of them was a status that disagreed with a
 * row that already existed, so each one here is the same comparison: what the rows say, what was
 * reported, and what the record may keep.
 */
const tool = (state: TurnStep['state'], cause?: string): TurnStep => ({
  kind: 'tool',
  state,
  ...(cause ? { cause } : {}),
});
const reply = (): TurnStep => ({ kind: 'reply', state: 'succeeded' });

test('a turn that gave up is not recorded as succeeded', () => {
  const verdict = turnVerdict(
    [tool('failed', 'The turn ended unfinished: the session ceiling')],
    'succeeded',
  );
  assert.equal(verdict.status, 'failed');
  assert.match(verdict.disagreement ?? '', /session ceiling/);
});

test('a turn that stopped for an approval is waiting, not failed', () => {
  const verdict = turnVerdict(
    [{ kind: 'approval', state: 'waiting', cause: 'waiting for your approval' }],
    'failed',
  );
  assert.equal(verdict.status, 'waiting');
  assert.match(verdict.disagreement ?? '', /waiting on the owner/);
});

test('a turn that answered is succeeded, not still running', () => {
  const verdict = turnVerdict([tool('succeeded'), reply()], 'running');
  assert.equal(verdict.status, 'succeeded');
  assert.match(verdict.disagreement ?? '', /answered and no step failed/);
});

test('a turn with no reply and no failure is not recorded as succeeded', () => {
  const verdict = turnVerdict([tool('succeeded')], 'succeeded');
  assert.equal(verdict.status, 'failed');
  assert.equal(verdict.unresolved, true);
  assert.match(verdict.disagreement ?? '', /no reply and no failure/);
});

test('a click that failed is not part of a succeeded turn', () => {
  const verdict = turnVerdict([tool('failed', 'browser_click_intercepted'), reply()], 'succeeded');
  assert.equal(verdict.status, 'failed');
  assert.match(verdict.disagreement ?? '', /browser_click_intercepted/);
});

test('a turn whose rows agree is left as it was reported', () => {
  assert.deepEqual(turnVerdict([tool('succeeded'), reply()], 'succeeded'), { status: 'succeeded' });
  assert.deepEqual(turnVerdict([tool('failed', 'it broke')], 'failed'), { status: 'failed' });
  assert.deepEqual(turnVerdict([{ kind: 'approval', state: 'waiting' }], 'waiting'), {
    status: 'waiting',
  });
});

test('a failure is never turned into a success, whatever the reply says', () => {
  const verdict = turnVerdict([tool('failed', 'the model refused the request'), reply()], 'failed');
  assert.equal(verdict.status, 'failed');
  assert.equal(verdict.disagreement, undefined);
});

test('steps that contradict each other resolve to waiting and say so', () => {
  const verdict = turnVerdict(
    [
      { kind: 'approval', state: 'waiting', cause: 'waiting for your approval' },
      tool('failed', 'it broke'),
    ],
    'failed',
  );
  assert.equal(verdict.status, 'waiting');
  assert.equal(verdict.unresolved, true);
  assert.match(verdict.disagreement ?? '', /waiting.*failed/);
});

test('a reply with a failure that has no cause is failed and marked unresolved', () => {
  const verdict = turnVerdict([tool('failed'), reply()], 'succeeded');
  assert.equal(verdict.status, 'failed');
  assert.equal(verdict.unresolved, true);
});

test('a turn the owner stopped or the lease expired keeps its own word', () => {
  assert.deepEqual(turnVerdict([tool('succeeded'), reply()], 'interrupted'), {
    status: 'interrupted',
  });
  assert.deepEqual(turnVerdict([tool('failed', 'x')], 'cancelled'), { status: 'cancelled' });
});

test('a turn with no rows at all is left alone, because there is nothing to compare', () => {
  assert.deepEqual(turnVerdict([], 'succeeded'), { status: 'succeeded' });
});

/*
 * The write is the part that has to hold: a turn that ends in a refused write is a turn with no row
 * at all, which is worse than a wrong row. The client below is the shape finishTurn uses, so the
 * assertions are on the SQL and the values it actually writes.
 */
function fakeClient(steps: Array<{ kind: string; state: string; cause: string | null }>) {
  const events: Array<{ type: string; summary: string }> = [];
  let written: unknown[] | undefined;
  const client = {
    query: async (sql: string, params?: unknown[]) => {
      if (sql.includes('FROM turn_events e JOIN turns'))
        return { rows: steps, rowCount: steps.length };
      if (sql.startsWith('UPDATE turns')) {
        written = params;
        return { rows: [{ id: 'turn' }], rowCount: 1 };
      }
      if (sql.startsWith('INSERT INTO turn_events')) {
        events.push({ type: String(params![2]), summary: String(params![3]) });
        return { rows: [], rowCount: 1 };
      }
      throw new Error(`unexpected query: ${sql.slice(0, 60)}`);
    },
  };
  return { client: client as never, events, written: () => written };
}

test('the row keeps the status its steps support, and names the disagreement', async () => {
  const { client, events, written } = fakeClient([
    { kind: 'tool', state: 'failed', cause: 'The turn ended unfinished: the session ceiling' },
  ]);
  const ended = await finishTurn(client, 'turn', 'succeeded');
  assert.equal(ended, true);
  assert.equal(written()![1], 'failed');
  const disagreement = events.find((event) => event.type === 'disagreement');
  assert.ok(disagreement, 'the disagreement is its own event');
  assert.match(disagreement.summary, /Recorded failed, not succeeded/);
  assert.match(disagreement.summary, /session ceiling/);
});

test('a turn whose steps agree ends with no disagreement event', async () => {
  const { client, events } = fakeClient([
    { kind: 'tool', state: 'succeeded', cause: null },
    { kind: 'reply', state: 'succeeded', cause: null },
  ]);
  assert.equal(await finishTurn(client, 'turn', 'succeeded'), true);
  assert.equal(
    events.some((event) => event.type === 'disagreement'),
    false,
  );
});

test('a turn that stopped for an approval is written waiting, and still ends', async () => {
  const { client, events, written } = fakeClient([
    { kind: 'tool', state: 'succeeded', cause: null },
  ]);
  const ended = await finishTurn(client, 'turn', 'failed', {
    waitingReason: 'waiting for your approval',
  });
  assert.equal(ended, true);
  assert.equal(written()![1], 'waiting');
  assert.match(
    events.find((event) => event.type === 'disagreement')?.summary ?? '',
    /waiting for your approval/,
  );
});
