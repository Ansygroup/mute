import assert from 'node:assert/strict';
import { test } from 'node:test';
import { approvalFor, type ApprovalPort } from '../src/shared/autonomy.ts';

// An initiative turn that wants an owner tool asks the store first.
// A granted approval is spent on this call; without one, a card is raised so the owner can answer.

const now = 1_000_000;

function port(overrides: Partial<ApprovalPort> = {}): ApprovalPort & { raised: string[] } {
  const raised: string[] = [];
  return {
    raised,
    grant: async () => null,
    raise: async (request) => {
      raised.push(`${request.action} ${request.target}`);
      return true;
    },
    ...overrides,
  };
}

test('a granted approval is handed to the decision and spent', async () => {
  const store = port({
    grant: async () => ({
      id: 'approval-fixture',
      action: 'send_message',
      target: 'to=telegram:owner',
      expiresAt: now + 60_000,
      used: false,
    }),
  });
  const result = await approvalFor(store, {
    tool: 'send_message',
    turnKind: 'initiative',
    target: 'to=telegram:owner',
    args: { to: 'telegram:owner', text: 'the report is ready' },
    now,
  });
  assert.ok(result.approval);
  assert.equal(result.approval.id, 'approval-fixture');
  assert.deepEqual(store.raised, []);
});

test('without a grant the call raises a card naming the tool and the target', async () => {
  const store = port();
  const result = await approvalFor(store, {
    tool: 'share_file',
    turnKind: 'initiative',
    target: 'path=/workspace/report.pdf',
    args: { path: '/workspace/report.pdf' },
    now,
  });
  assert.equal(result.approval, undefined);
  assert.deepEqual(store.raised, ['share_file path=/workspace/report.pdf']);
});

test('an interactive turn never asks the store', async () => {
  let asked = 0;
  const store = port({
    grant: async () => {
      asked += 1;
      return null;
    },
  });
  const result = await approvalFor(store, {
    tool: 'send_message',
    turnKind: 'interactive',
    target: 'to=telegram:owner',
    args: { to: 'telegram:owner', text: 'hello' },
    now,
  });
  assert.equal(result.approval, undefined);
  assert.equal(asked, 0);
  assert.deepEqual(store.raised, []);
});

test('an unattended tool never asks the store', async () => {
  let asked = 0;
  const store = port({
    grant: async () => {
      asked += 1;
      return null;
    },
  });
  await approvalFor(store, {
    tool: 'workspace_read',
    turnKind: 'initiative',
    target: 'a.txt',
    args: { path: 'a.txt' },
    now,
  });
  assert.equal(asked, 0);
});

test('a browser read asks nothing, because the gate lets it through', async () => {
  const store = port();
  const result = await approvalFor(store, {
    tool: 'browser',
    turnKind: 'initiative',
    target: 'url=https://site.example',
    args: { action: 'snapshot' },
    now,
  });
  assert.equal(result.approval, undefined);
  // No card: a yes would change nothing, so there is nothing to ask.
  assert.deepEqual(store.raised, []);
});

test('a browser step that acts still asks, and is refused until the owner answers', async () => {
  const store = port();
  const result = await approvalFor(store, {
    tool: 'browser',
    turnKind: 'initiative',
    target: 'url=https://site.example',
    args: { action: 'click', selector: '#buy' },
    now,
  });
  assert.equal(result.approval, undefined);
  assert.deepEqual(store.raised, ['browser url=https://site.example']);
});

test('a never tool raises nothing: no approval can buy it', async () => {
  const store = port();
  await approvalFor(store, {
    tool: 'pay',
    turnKind: 'initiative',
    target: 'shop:1',
    args: { total: '42.00', currency: 'USD' },
    now,
  });
  assert.deepEqual(store.raised, []);
});

test('the store is asked for the exact payload, not only the target', async () => {
  const seen: { action: string; target: string; args: Record<string, unknown> }[] = [];
  const store = port({
    grant: async (request) => {
      seen.push(request);
      return null;
    },
    raise: async (request) => {
      seen.push(request);
      return true;
    },
  });
  await approvalFor(store, {
    tool: 'send_message',
    turnKind: 'initiative',
    target: 'to=telegram:owner',
    args: { to: 'telegram:owner', text: 'the report is ready' },
    now,
  });
  assert.deepEqual(seen[0].args, { to: 'telegram:owner', text: 'the report is ready' });
  assert.deepEqual(seen[1].args, { to: 'telegram:owner', text: 'the report is ready' });
});
