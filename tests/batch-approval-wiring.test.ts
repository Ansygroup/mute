import assert from 'node:assert/strict';
import { test } from 'node:test';
import { stepApproval } from '../src/runtime/batch-gate.ts';
import type { ApprovalPort, TurnKind } from '../src/shared/autonomy.ts';

// The batch rule at the call site the runtime uses: one assistant message's calls are decided
// together, before the first of them runs. `stepApproval` is what src/runtime/index.ts calls, and
// the predicate inside it is decideToolCall's own answer, so these cases fail if a second idea of
// "is this a read" appears beside the gate.

function store(answered: string[] = []) {
  const raised: string[] = [];
  const port: ApprovalPort = {
    grant: async () => null,
    raise: async (request) => {
      raised.push(`${request.action} ${request.target}`);
      return true;
    },
    outstanding: async (request) => answered.includes(`${request.action} ${request.target}`),
  };
  return { port, raised };
}

const read = (url: string) => ({ action: 'read_source', args: { url } });
const send = (text: string) => ({
  action: 'send_message',
  args: { to: 'telegram:owner', text },
});
const initiative: TurnKind = 'initiative';

// The case the rule exists for: a read before a mutation does not run and then wait.
test('a step with one mutating call asks before any of it runs', async () => {
  const { port, raised } = store();
  const refusal = await stepApproval({
    calls: [read('https://example.com/a'), send('the report is ready')],
    turnKind: initiative,
    approvals: port,
  });
  assert.match(refusal ?? '', /send_message/);
  assert.match(refusal ?? '', /nothing in this step ran/);
  assert.deepEqual(raised, ['send_message to=telegram:owner']);
});

test('a step of reads runs without asking', async () => {
  const { port, raised } = store();
  const refusal = await stepApproval({
    calls: [read('https://example.com/a'), read('https://example.com/b')],
    turnKind: initiative,
    approvals: port,
  });
  assert.equal(refusal, undefined);
  assert.deepEqual(raised, []);
});

test('a mutating call last in the step is found before the first one runs', async () => {
  const { port, raised } = store();
  const refusal = await stepApproval({
    calls: [read('https://example.com/a'), { action: 'site_read', args: { url: 'x' } }, send('hi')],
    turnKind: initiative,
    approvals: port,
  });
  assert.match(refusal ?? '', /send_message/);
  assert.deepEqual(raised, ['send_message to=telegram:owner']);
});

test('a tool nobody classified counts as mutating', async () => {
  const { port, raised } = store();
  const refusal = await stepApproval({
    calls: [
      read('https://example.com/a'),
      { action: 'a_tool_added_tomorrow', args: { path: '/a' } },
    ],
    turnKind: initiative,
    approvals: port,
  });
  assert.match(refusal ?? '', /a_tool_added_tomorrow/);
  assert.deepEqual(raised, ['a_tool_added_tomorrow path=/a']);
});

// The gate's answer, not a list of read-only names: a turn the owner is in asks nothing.
test('a step in the owner’s own turn runs whole without asking', async () => {
  const { port, raised } = store();
  const refusal = await stepApproval({
    calls: [read('https://example.com/a'), send('the report is ready')],
    turnKind: 'interactive',
    approvals: port,
  });
  assert.equal(refusal, undefined);
  assert.deepEqual(raised, []);
});

// A card the owner cannot answer usefully is not a question: the call is refused in the gate's words.
test('a call no answer can buy is refused without a card', async () => {
  const { port, raised } = store();
  const refusal = await stepApproval({
    calls: [read('https://example.com/a'), { action: 'pay', args: { to: 'shop:1' } }],
    turnKind: initiative,
    approvals: port,
  });
  assert.match(refusal ?? '', /never/);
  assert.deepEqual(raised, []);
});

// The retry after the owner answered: the yes is still waiting, so the step is not asked again.
test('an answer already waiting lets the step start', async () => {
  const { port, raised } = store(['send_message to=telegram:owner']);
  const refusal = await stepApproval({
    calls: [read('https://example.com/a'), send('the report is ready')],
    turnKind: initiative,
    approvals: port,
  });
  assert.equal(refusal, undefined);
  assert.deepEqual(raised, []);
});

// One question for the step, not one per mutating call.
test('a step with two mutating calls asks once', async () => {
  const { port, raised } = store();
  const refusal = await stepApproval({
    calls: [send('one'), { action: 'share_file', args: { path: '/a.txt' } }],
    turnKind: initiative,
    approvals: port,
  });
  assert.match(refusal ?? '', /send_message/);
  assert.deepEqual(raised, ['send_message to=telegram:owner']);
});

// A call that names nothing an approval can bind to cannot be approved, so it is refused rather
// than raised as a question with no answer.
test('a mutating call with no target is refused without a card', async () => {
  const { port, raised } = store();
  const refusal = await stepApproval({
    calls: [read('https://example.com/a'), { action: 'send_message', args: { text: 'hi' } }],
    turnKind: initiative,
    approvals: port,
  });
  assert.match(refusal ?? '', /send_message/);
  assert.deepEqual(raised, []);
});
