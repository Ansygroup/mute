import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { decideWorkerCall, type PermitStore } from '../src/server/farm/authority.ts';
import { decideToolCall } from '../src/shared/autonomy.ts';

/** A permit store that behaves like the table: one decrement per grant, atomic under concurrency. */
function store(
  permits: Array<{ action: string; target: string; remaining: number; expiresAt: number }>,
) {
  const notes: Array<{ action: string; target: string; reason: string }> = [];
  const api: PermitStore = {
    async take(action, target, now) {
      const permit = permits.find(
        (candidate) =>
          candidate.action === action && candidate.target === target && candidate.expiresAt > now,
      );
      if (!permit || permit.remaining <= 0) return undefined;
      permit.remaining -= 1;
      return { expiresAt: permit.expiresAt };
    },
    async note(request) {
      notes.push(request);
    },
  };
  return { api, permits, notes };
}

const future = Date.now() + 60_000;

describe('a worker of a farm', () => {
  test('reads and writes inside its own space without asking anyone', async () => {
    const { api, notes } = store([]);
    const decision = await decideWorkerCall(api, { tool: 'workspace_read', target: 'path=a.txt' });
    assert.equal(decision.allow, true);
    assert.equal(notes.length, 0);
  });

  test('a hundred workers asking for one permission get one yes', async () => {
    const { api } = store([
      { action: 'send_message', target: 'to=ana@example.com', remaining: 1, expiresAt: future },
    ]);
    const decisions = await Promise.all(
      Array.from({ length: 100 }, () =>
        decideWorkerCall(api, { tool: 'send_message', target: 'to=ana@example.com' }),
      ),
    );
    assert.equal(decisions.filter((decision) => decision.allow).length, 1);
  });

  test('without a permit the worker is refused and the owner hears why once per worker', async () => {
    const { api, notes } = store([]);
    const decision = await decideWorkerCall(api, {
      tool: 'send_message',
      target: 'to=ana@example.com',
    });
    assert.equal(decision.allow, false);
    assert.match(decision.allow ? '' : decision.reason, /no permit/);
    assert.equal(notes.length, 1);
    assert.equal(notes[0]?.action, 'send_message');
  });

  test('a permit for one target does not cover another', async () => {
    const { api } = store([
      { action: 'send_message', target: 'to=ana@example.com', remaining: 1, expiresAt: future },
    ]);
    const decision = await decideWorkerCall(api, {
      tool: 'send_message',
      target: 'to=bo@example.com',
    });
    assert.equal(decision.allow, false);
  });

  test('an expired permit is no permit', async () => {
    const { api } = store([
      {
        action: 'send_message',
        target: 'to=ana@example.com',
        remaining: 1,
        expiresAt: Date.now() - 1,
      },
    ]);
    const decision = await decideWorkerCall(api, {
      tool: 'send_message',
      target: 'to=ana@example.com',
    });
    assert.equal(decision.allow, false);
  });

  test('no permit buys a tool that no approval can buy', async () => {
    const { api } = store([
      { action: 'pay', target: 'id=order-1', remaining: 5, expiresAt: future },
    ]);
    const decision = await decideWorkerCall(api, { tool: 'pay', target: 'id=order-1' });
    assert.equal(decision.allow, false);
  });

  test('the worker gate decides what the turn gate would decide', async () => {
    const { api } = store([
      { action: 'share_file', target: 'file=plan.md', remaining: 1, expiresAt: future },
    ]);
    const allowed = await decideWorkerCall(api, { tool: 'share_file', target: 'file=plan.md' });
    const sameTurn = decideToolCall({
      tool: 'share_file',
      turnKind: 'initiative',
      target: 'file=plan.md',
      approval: { action: 'share_file', target: 'file=plan.md', expiresAt: future, used: false },
    });
    assert.deepEqual(allowed, sameTurn);
  });
});
