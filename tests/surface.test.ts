import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CLOSED_LIMIT,
  initialState,
  parseIntent,
  reduce,
  type SurfaceIntent,
  type SurfaceState,
} from '../src/shared/surface.ts';

// The rules the architect fixed for the surface contract, held here so a later change to the reducer
// Cannot quietly undo them. These run without a server, a browser or a database.

const at = '2026-12-19T13:00:00.000Z';

function opened(...ids: string[]): SurfaceState {
  let state = initialState(at);
  for (const id of ids) {
    const result = reduce(
      state,
      {
        type: 'open',
        card: { id, kind: 'tasks', title: id },
        expectedRevision: state.revision,
        initiator: 'owner',
      },
      at,
    );
    assert.ok(result.ok, `open ${id}`);
    state = result.state;
  }
  return state;
}

test('an intent that read an older revision is refused rather than overwriting', () => {
  const state = opened('a');
  const stale = reduce(
    state,
    { type: 'close', expectedRevision: state.revision - 1, initiator: 'owner' },
    at,
  );
  assert.deepEqual(stale, { ok: false, reason: 'stale' });
});

test('open puts the card in front and every accepted intent increments the revision', () => {
  const state = opened('a', 'b');
  assert.equal(state.front, 'b');
  assert.equal(state.revision, 2);
  assert.deepEqual(
    state.cards.map((card) => card.id),
    ['a', 'b'],
  );
});

test('close with an id closes that card wherever it sits, not only the front one', () => {
  const state = opened('a', 'b');
  const result = reduce(
    state,
    { type: 'close', card: 'a', expectedRevision: state.revision, initiator: 'owner' },
    at,
  );
  assert.ok(result.ok);
  assert.deepEqual(
    result.state.cards.map((card) => card.id),
    ['b'],
  );
  assert.equal(result.state.front, 'b');
  assert.deepEqual(result.state.closed[0], { card: 'a', at, initiator: 'owner' });
});

test('back drops one level, which is the front card', () => {
  const state = opened('a', 'b');
  const result = reduce(
    state,
    { type: 'back', expectedRevision: state.revision, initiator: 'owner' },
    at,
  );
  assert.ok(result.ok);
  assert.deepEqual(
    result.state.cards.map((card) => card.id),
    ['a'],
  );
  assert.equal(result.state.front, 'a');
});

test('a card that was never opened is not the same fact as one the owner closed', () => {
  const state = opened('a');
  const unknown = reduce(
    state,
    { type: 'close', card: 'never-opened', expectedRevision: state.revision, initiator: 'owner' },
    at,
  );
  assert.deepEqual(unknown, { ok: false, reason: 'unknown_card' });
  assert.deepEqual(state.closed, []);
});

test('closed remembers the last twenty and the initiator of each', () => {
  let state = initialState(at);
  for (let index = 0; index < CLOSED_LIMIT + 5; index += 1) {
    const open = reduce(
      state,
      {
        type: 'open',
        card: { id: `card-${index}`, kind: 'tasks', title: `card ${index}` },
        expectedRevision: state.revision,
        initiator: index % 2 === 0 ? 'owner' : 'agent',
      },
      at,
    );
    assert.ok(open.ok);
    const close = reduce(
      open.state,
      {
        type: 'close',
        expectedRevision: open.state.revision,
        initiator: index % 2 === 0 ? 'owner' : 'agent',
      },
      at,
    );
    assert.ok(close.ok);
    state = close.state;
  }
  assert.equal(state.closed.length, CLOSED_LIMIT);
  assert.equal(state.closed[0]!.card, `card-${CLOSED_LIMIT + 4}`);
  // The last card opened and closed in that loop is index CLOSED_LIMIT + 4, which is even, so the
  // Owner closed it and the agent closed the one before it.
  assert.equal(state.closed[0]!.initiator, 'owner');
  assert.equal(state.closed[1]!.initiator, 'agent');
});

test('the agent may draft into the composer, visibly, and may not send', () => {
  const state = opened('a');
  const draft = reduce(
    state,
    {
      type: 'draft',
      text: 'book the clinic',
      expectedRevision: state.revision,
      initiator: 'agent',
    },
    at,
  );
  assert.ok(draft.ok);
  assert.equal(draft.state.composer.draft, 'book the clinic');
  assert.equal(draft.state.composer.typing, 'agent');
  assert.equal(draft.state.composer.expanded, true);

  const send = reduce(
    draft.state,
    {
      type: 'send',
      text: 'book the clinic',
      expectedRevision: draft.state.revision,
      initiator: 'agent',
    },
    at,
  );
  assert.deepEqual(send, { ok: false, reason: 'agent_cannot_send' });
});

test('the owner can send, and sending clears the draft', () => {
  const state = opened('a');
  const result = reduce(
    state,
    { type: 'send', text: 'hello', expectedRevision: state.revision, initiator: 'owner' },
    at,
  );
  assert.ok(result.ok);
  assert.equal(result.state.composer.draft, '');
  assert.equal(result.state.composer.typing, undefined);
});

test('collapse is card size and keeps the card, its state and its place in the stack', () => {
  const state = opened('a', 'b');
  const result = reduce(
    state,
    { type: 'collapse', card: 'a', expectedRevision: state.revision, initiator: 'owner' },
    at,
  );
  assert.ok(result.ok);
  assert.equal(result.state.cards.length, 2);
  assert.equal(result.state.cards[0]!.state, 'collapsed');
  assert.equal(result.state.front, 'b');
  assert.deepEqual(result.state.closed, []);
  const expand = reduce(
    result.state,
    { type: 'expand', card: 'a', expectedRevision: result.state.revision, initiator: 'owner' },
    at,
  );
  assert.ok(expand.ok);
  assert.equal(expand.state.cards[0]!.state, 'open');
});

test('focus moves the front of the stack without touching card size', () => {
  const state = opened('a', 'b');
  const result = reduce(
    state,
    { type: 'focus', card: 'a', expectedRevision: state.revision, initiator: 'owner' },
    at,
  );
  assert.ok(result.ok);
  assert.equal(result.state.front, 'a');
  assert.equal(result.state.cards[0]!.state, 'open');
});

test('the parser refuses junk instead of applying half an intent', () => {
  assert.equal(parseIntent(null), undefined);
  assert.equal(parseIntent('open'), undefined);
  assert.equal(parseIntent({ type: 'open', expectedRevision: 1, initiator: 'owner' }), undefined);
  assert.equal(
    parseIntent({ type: 'open', card: { id: 'a' }, expectedRevision: 1, initiator: 'owner' }),
    undefined,
  );
  assert.equal(
    parseIntent({ type: 'open', card: { id: 'a', kind: 'k', title: 't' }, initiator: 'owner' }),
    undefined,
  );
  assert.equal(
    parseIntent({
      type: 'open',
      card: { id: 'a', kind: 'k', title: 't' },
      expectedRevision: 1.5,
      initiator: 'owner',
    }),
    undefined,
  );
  assert.equal(
    parseIntent({
      type: 'open',
      card: { id: 'a', kind: 'k', title: 't' },
      expectedRevision: 1,
      initiator: 'system',
    }),
    undefined,
  );
  assert.equal(
    parseIntent({ type: 'teleport', expectedRevision: 1, initiator: 'owner' }),
    undefined,
  );
});

test('the parser accepts every intent the reducer handles', () => {
  const intents: unknown[] = [
    {
      type: 'open',
      card: { id: 'a', kind: 'tasks', title: 'Tasks' },
      expectedRevision: 0,
      initiator: 'agent',
    },
    { type: 'close', expectedRevision: 0, initiator: 'owner' },
    { type: 'close', card: 'a', expectedRevision: 0, initiator: 'agent' },
    { type: 'back', expectedRevision: 0, initiator: 'owner' },
    { type: 'focus', card: 'a', expectedRevision: 0, initiator: 'owner' },
    { type: 'expand', card: 'a', expectedRevision: 0, initiator: 'owner' },
    { type: 'collapse', card: 'a', expectedRevision: 0, initiator: 'owner' },
    { type: 'draft', text: 'hi', expectedRevision: 0, initiator: 'agent' },
    { type: 'send', text: 'hi', expectedRevision: 0, initiator: 'owner' },
  ];
  for (const intent of intents) assert.ok(parseIntent(intent), JSON.stringify(intent));
  const parsed = parseIntent(intents[0]) as SurfaceIntent;
  assert.equal(parsed.type, 'open');
});

test('"show me everything" opens every card in one write, and ordinals follow the order he sees', () => {
  let state = initialState(at);
  const all = reduce(
    state,
    {
      type: 'openAll',
      cards: [
        { id: 'projects', kind: 'projects', title: 'Projects' },
        { id: 'running', kind: 'tasks', title: 'Running' },
        { id: 'waiting', kind: 'waiting', title: 'Waiting on you' },
      ],
      expectedRevision: state.revision,
      initiator: 'owner',
    },
    at,
  );
  assert.ok(all.ok);
  state = all.state;
  assert.deepEqual(
    state.cards.map((card) => card.id),
    ['projects', 'running', 'waiting'],
  );
  // The second card he sees is `running`, so "اقفل التاني" closes that one, not the second inserted.
  const closed = reduce(
    state,
    { type: 'close', position: 2, expectedRevision: state.revision, initiator: 'owner' },
    at,
  );
  assert.ok(closed.ok);
  assert.deepEqual(
    closed.state.cards.map((card) => card.id),
    ['projects', 'waiting'],
  );
  assert.equal(closed.state.closed[0]!.card, 'running');
});

test('a position with no card at it is refused, not silently ignored', () => {
  const state = opened('a');
  const result = reduce(
    state,
    { type: 'close', position: 9, expectedRevision: state.revision, initiator: 'owner' },
    at,
  );
  assert.deepEqual(result, { ok: false, reason: 'unknown_position' });
});

test('Mute moves its own cursor and never the owner’s', () => {
  const state = opened('a');
  const agent = reduce(
    state,
    {
      type: 'cursor',
      who: 'agent',
      card: 'a',
      expectedRevision: state.revision,
      initiator: 'agent',
    },
    at,
  );
  assert.ok(agent.ok);
  assert.equal(agent.state.cursors.agent.card, 'a');
  assert.equal(agent.state.cursors.owner.card, null);

  const owner = reduce(
    agent.state,
    {
      type: 'cursor',
      who: 'owner',
      card: 'a',
      expectedRevision: agent.state.revision,
      initiator: 'agent',
    },
    at,
  );
  assert.deepEqual(owner, { ok: false, reason: 'owner_cursor' });

  const mine = reduce(
    agent.state,
    {
      type: 'cursor',
      who: 'owner',
      card: 'a',
      expectedRevision: agent.state.revision,
      initiator: 'owner',
    },
    at,
  );
  assert.ok(mine.ok);
  assert.equal(mine.state.cursors.owner.card, 'a');
});
