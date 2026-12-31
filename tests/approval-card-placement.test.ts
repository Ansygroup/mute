import assert from 'node:assert/strict';
import test from 'node:test';
import { cardPlacement } from '../src/server/approvals.ts';

/*
 * Where a card lands is what decides whether the owner's answer resumes the work. A card raised by a
 * turn that has a thread of its own goes into that thread and carries that turn's id, so the reply
 * re-enters the turn that asked. A turn with no thread of its own has nothing to bind to, and the
 * caller keeps its own fallback rather than being handed a guess.
 */
function stubPool(rows: Array<{ thread_id: string }>) {
  const queries: Array<{ text: string; values: unknown[] | undefined }> = [];
  const pool = {
    query: async (text: string, values?: unknown[]) => {
      queries.push({ text, values });
      return { rows };
    },
  };
  return { pool: pool as unknown as import('pg').Pool, queries };
}

test("a card raised by a turn lands in that turn's thread, bound to it", async () => {
  const { pool, queries } = stubPool([{ thread_id: 'thread-1' }]);
  assert.deepEqual(await cardPlacement(pool, 'owner-1', 'turn-1'), {
    threadId: 'thread-1',
    turnId: 'turn-1',
  });
  assert.equal(queries.length, 1);
  assert.match(queries[0]!.text, /archived_at IS NULL/);
  assert.deepEqual(queries[0]!.values, ['turn-1', 'owner-1']);
});

test('a turn with no thread of its own is not given one', async () => {
  const archived = stubPool([]);
  assert.equal(await cardPlacement(archived.pool, 'owner-1', 'turn-1'), undefined);
  assert.equal(archived.queries.length, 1);

  const noTurn = stubPool([{ thread_id: 'thread-1' }]);
  assert.equal(await cardPlacement(noTurn.pool, 'owner-1', null), undefined);
  assert.equal(noTurn.queries.length, 0, 'no lookup when there is no turn to bind');
});
