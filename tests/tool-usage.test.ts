import assert from 'node:assert/strict';
import test from 'node:test';
import { createToolUsage } from '../src/server/tool-usage.ts';

function fakePool() {
  const queries: Array<{ text: string; values: unknown[] }> = [];
  return {
    queries,
    pool: {
      query: async (text: string, values: unknown[]) => {
        queries.push({ text, values });
        return { rowCount: 1, rows: [] };
      },
    } as never,
  };
}

test('a tool run is stored as a name and two sizes, never the arguments or the result', async () => {
  const { queries, pool } = fakePool();
  const usage = createToolUsage({ pool, ownerId: 'owner-1' });
  usage.record('6a0f4b6e-1c1d-4f4e-8b0f-2b0c9d1e2f30', {
    name: 'read',
    argumentCharacters: 42,
    resultCharacters: 1200,
  });
  const insert = queries.find((query) => query.text.includes('INSERT INTO tool_usage'))!;
  assert.ok(insert, 'an insert is queued');
  const values = insert.values.map(String);
  assert.ok(values.includes('read'));
  assert.ok(values.includes('42'));
  assert.ok(values.includes('1200'));
  assert.equal(values.length, 6);
  for (const value of values) assert.ok(!value.includes('workspace'), 'no path or body leaks in');
});

test('usage is only recorded for a turn the owner has', () => {
  const { queries, pool } = fakePool();
  const usage = createToolUsage({ pool, ownerId: 'owner-1' });
  usage.record('6a0f4b6e-1c1d-4f4e-8b0f-2b0c9d1e2f30', {
    name: 'task',
    argumentCharacters: 3,
    resultCharacters: 9,
  });
  const insert = queries.find((query) => query.text.includes('INSERT INTO tool_usage'))!;
  assert.match(insert.text, /WHERE EXISTS \(SELECT 1 FROM turns WHERE id=\$3 AND owner_id=\$2\)/);
});
