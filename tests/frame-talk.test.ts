import assert from 'node:assert/strict';
import test from 'node:test';
import { talkEmpty, talkRows, talkSteps } from '../src/frame/talk.ts';

const said = {
  id: 'm1',
  role: 'user',
  text: 'book a table for four',
  createdAt: '2026-12-23T18:04:00Z',
};
const answered = {
  id: 'm2',
  role: 'assistant',
  text: 'Four have a table at eight.',
  createdAt: '2026-12-23T18:05:00Z',
};

test('the conversation keeps its order and its sides', () => {
  const rows = talkRows([said, answered]);
  assert.deepEqual(
    rows.map((row) => [row.id, row.from, row.text]),
    [
      ['m1', 'you', 'book a table for four'],
      ['m2', 'mute', 'Four have a table at eight.'],
    ],
  );
});

test('what the owner said is what the server shows, not what it stored', () => {
  const rows = talkRows([{ ...said, displayText: 'book a table for four at eight' }]);
  assert.equal(rows[0]?.text, 'book a table for four at eight');
});

test('a row with nothing to say and nothing to show is not a row', () => {
  assert.deepEqual(talkRows([{ id: 'm3', role: 'assistant', text: '   ' }]), []);
  assert.deepEqual(talkRows([{ id: 'm4', role: 'system', text: 'ignored' }]), []);
  assert.deepEqual(talkRows([null, 42, 'text']), []);
});

test('text still arriving is the last thing said', () => {
  const rows = talkRows([said], { 'stream-1': 'Four have a table', 'stream-2': '  ' });
  assert.deepEqual(
    rows.map((row) => [row.id, row.from, row.text]),
    [
      ['m1', 'you', 'book a table for four'],
      ['stream:stream-1', 'mute', 'Four have a table'],
    ],
  );
});

const waiting = {
  id: 'm5',
  role: 'assistant',
  text: '',
  approval: {
    id: 'a1',
    state: 'pending',
    app: 'Resy',
    title: 'Hold a table for four',
    cardQuestion: 'Hold a table for four at eight?',
    fields: [{ label: 'Card', value: 'ends 4242, held not charged' }],
  },
};

test('a waiting approval is the gate, with what it touches', () => {
  const [row] = talkRows([waiting]);
  assert.equal(row?.text, '');
  assert.deepEqual(row?.approval, {
    id: 'a1',
    state: 'pending',
    label: 'Resy',
    question: 'Hold a table for four at eight?',
    touches: ['Card: ends 4242, held not charged'],
  });
});

test('an answered approval keeps its card, because it is the record of what was asked', () => {
  for (const state of ['working', 'done', 'declined', 'expired', 'uncertain'] as const) {
    const [row] = talkRows([{ ...waiting, approval: { ...waiting.approval, state } }]);
    assert.equal(row?.id, 'm5');
    assert.deepEqual(row?.approval, {
      id: 'a1',
      state,
      label: 'Resy',
      question: 'Hold a table for four at eight?',
      touches: ['Card: ends 4242, held not charged'],
    });
  }
});

test('a failure is carried with the card, and a decline is not a failure', () => {
  const [failed] = talkRows([
    {
      ...waiting,
      approval: {
        ...waiting.approval,
        state: 'uncertain',
        failure: 'The table was held and the confirmation did not come back.',
      },
    },
  ]);
  assert.equal(failed?.approval?.state, 'uncertain');
  assert.equal(
    failed?.approval?.failure,
    'The table was held and the confirmation did not come back.',
  );

  const [declined] = talkRows([
    {
      ...waiting,
      approval: { ...waiting.approval, state: 'declined', decline: 'No, keep the small table' },
    },
  ]);
  assert.equal(declined?.approval?.state, 'declined');
  assert.equal(declined?.approval?.failure, undefined);
});

test('an approval state the frame does not know is drawn as expired, never dropped', () => {
  const [row] = talkRows([{ ...waiting, approval: { ...waiting.approval, state: 'settled' } }]);
  assert.equal(row?.approval?.state, 'expired');
});

test('an approval with nothing to name itself with falls back to its title', () => {
  const [row] = talkRows([
    {
      id: 'm6',
      role: 'assistant',
      text: '',
      approval: { id: 'a2', state: 'pending', title: 'Send it' },
    },
  ]);
  assert.deepEqual(row?.approval, {
    id: 'a2',
    state: 'pending',
    label: 'Approval',
    question: 'Send it',
    touches: ['Send it'],
  });
});

const choices = {
  options: [
    { id: 'c1', label: 'The window table' },
    { id: 'c2', label: 'The bar', description: 'First come, first served' },
  ],
  multiple: false,
};

const asking = {
  id: 'm7',
  role: 'assistant',
  text: 'Which table?',
  answerChoices: choices,
  answerChoicesPending: true,
  interaction: { id: 'i1', status: 'open' },
};

test('a choice card carries its options, the interaction, and whether it is open', () => {
  const [row] = talkRows([asking]);
  assert.equal(row?.text, 'Which table?');
  assert.deepEqual(row?.choice, {
    interactionId: 'i1',
    multiple: false,
    state: 'open',
    options: [
      { id: 'c1', label: 'The window table' },
      { id: 'c2', label: 'The bar', detail: 'First come, first served' },
    ],
    chosen: [],
  });
});

test('a card with no words around it is still a row', () => {
  const rows = talkRows([{ ...asking, text: '' }]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0]?.choice?.state, 'open');
});

test('an answered card shows what was chosen and asks nothing', () => {
  const [row] = talkRows([
    {
      ...asking,
      answerChoicesPending: false,
      interaction: { id: 'i1', status: 'selected', selectedOptionIds: ['c2'] },
      choiceAnswer: { choiceIds: ['c2'] },
    },
  ]);
  assert.equal(row?.choice?.state, 'answered');
  assert.deepEqual(row?.choice?.chosen, ['c2']);
});

test('a card the server closed says so instead of disappearing', () => {
  const closed = talkRows([
    {
      ...asking,
      answerChoicesPending: false,
      interaction: { id: 'i1', status: 'expired' },
    },
  ]);
  assert.equal(closed[0]?.choice?.state, 'closed');
  const superseded = talkRows([
    { ...asking, answerChoicesPending: false, interaction: { id: 'i1', status: 'superseded' } },
  ]);
  assert.equal(superseded[0]?.choice?.state, 'closed');
});

test('a chosen id the card does not offer is not a choice it made', () => {
  const [row] = talkRows([
    {
      ...asking,
      answerChoicesPending: false,
      interaction: { id: 'i1', status: 'selected', selectedOptionIds: ['gone'] },
    },
  ]);
  assert.deepEqual(row?.choice?.chosen, []);
  assert.equal(row?.choice?.state, 'closed');
});

test('a card with no usable options is not a card', () => {
  assert.deepEqual(
    talkRows([{ id: 'm8', role: 'assistant', text: '', answerChoices: { options: [] } }]),
    [],
  );
  assert.equal(talkRows([{ ...asking, answerChoices: undefined }])[0]?.choice, undefined);
});

test('a card with no interaction still reads its options', () => {
  const [row] = talkRows([{ ...asking, interaction: undefined }]);
  assert.equal(row?.choice?.interactionId, '');
  assert.equal(row?.choice?.state, 'open');
});

test('an open interaction is open even when the turn is no longer flagged as waiting', () => {
  const [row] = talkRows([{ ...asking, answerChoicesPending: false }]);
  assert.equal(row?.choice?.state, 'open');
});

test('nothing said and nothing arriving is the empty conversation', () => {
  assert.equal(talkEmpty(talkRows([])), true);
  assert.equal(talkEmpty(talkRows([said])), false);
  assert.equal(talkEmpty(talkRows([], { s: 'still talking' })), false);
  assert.equal(talkEmpty(talkRows([{ ...asking, text: '' }])), false);
});

test('the work in flight is steps, with what is done above what is happening', () => {
  const turns = [{ id: 't1', status: 'running' }];
  const activity = [
    {
      turnId: 't1',
      title: 'Booking a table',
      step: 'Holding the window table',
      doing: 'tool',
      // newest first, which is what the activity query aggregates
      recent: [{ summary: 'Checked the times' }, { summary: 'Read the four menus' }],
    },
  ];
  assert.deepEqual(talkSteps(turns, activity), {
    title: 'Booking a table',
    count: '3 steps',
    steps: [
      { text: 'Read the four menus', state: 'done' },
      { text: 'Checked the times', state: 'done' },
      { text: 'Holding the window table', state: 'now' },
    ],
  });
});

test('a step that repeats a line above it is still its own row', () => {
  const steps = talkSteps(
    [{ id: 't1', status: 'running' }],
    [
      {
        turnId: 't1',
        title: 'Booking a table',
        step: 'Checked the times',
        doing: 'tool',
        recent: [{ summary: 'Checked the times' }],
      },
    ],
  );
  assert.deepEqual(steps?.steps, [
    { text: 'Checked the times', state: 'done' },
    { text: 'Checked the times', state: 'now' },
  ]);
});

test('no turn in flight means no steps, whatever the activity says', () => {
  assert.equal(talkSteps([{ id: 't1', status: 'waiting' }], [{ turnId: 't1', step: 'x' }]), null);
  assert.equal(talkSteps([{ id: 't1', status: 'running' }], []), null);
  assert.equal(talkSteps(undefined, undefined), null);
  assert.equal(talkSteps([{ id: 't1', status: 'running' }], [{ turnId: 't2', step: 'x' }]), null);
});

test('a turn with no activity line still says it is working', () => {
  assert.deepEqual(
    talkSteps([{ id: 't1', status: 'running' }], [{ turnId: 't1', title: 'Booking' }]),
    { title: 'Booking', steps: [{ text: 'Booking', state: 'now' }] },
  );
});

test('the done lines read in the order they were done, not newest first', () => {
  const turns = [{ id: 't1', status: 'running' }];
  // What the activity query actually returns: the latest tool call first.
  const activity = [
    {
      turnId: 't1',
      title: 'Booking a table',
      step: 'Holding the window table',
      doing: 'tool',
      recent: [{ summary: 'Searched the web' }, { summary: 'Read a web page' }],
    },
  ];
  const steps = talkSteps(turns, activity);
  assert.deepEqual(
    steps?.steps.map((step) => [step.text, step.state]),
    [
      ['Read a web page', 'done'],
      ['Searched the web', 'done'],
      ['Holding the window table', 'now'],
    ],
  );
});

test('each step carries the time the row says, and nothing when the row says nothing', () => {
  const turns = [{ id: 't1', status: 'running' }];
  const timed = [
    {
      turnId: 't1',
      title: 'Booking a table',
      step: 'Holding the window table',
      doing: 'tool',
      quietSince: '2026-12-23T18:12:00Z',
      recent: [
        { summary: 'Checked the times', at: '2026-12-23T18:09:00Z' },
        { summary: 'Read the four menus', at: '2026-12-23T18:07:00Z' },
      ],
    },
  ];
  const steps = talkSteps(turns, timed)?.steps ?? [];
  assert.equal(steps.length, 3);
  for (const step of steps) assert.match(step.at ?? '', /\d{1,2}:\d{2}/);

  const untimed = [
    {
      turnId: 't1',
      title: 'Booking a table',
      step: 'Holding the window table',
      doing: 'tool',
      recent: [{ summary: 'Checked the times' }],
    },
  ];
  for (const step of talkSteps(turns, untimed)?.steps ?? []) assert.equal(step.at, undefined);
});
