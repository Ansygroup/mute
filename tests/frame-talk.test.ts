import assert from 'node:assert/strict';
import test from 'node:test';
import { talkEmpty, talkRows } from '../src/frame/talk.ts';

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

test('a row with nothing to say is not a row', () => {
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

test('an approval is drawn only while it is waiting for an answer', () => {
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
  const [row] = talkRows([waiting]);
  assert.equal(row?.text, '');
  assert.deepEqual(row?.approval, {
    id: 'a1',
    label: 'Resy',
    question: 'Hold a table for four at eight?',
    touches: ['Card: ends 4242, held not charged'],
  });

  const answeredApproval = { ...waiting, approval: { ...waiting.approval, state: 'confirmed' } };
  assert.deepEqual(talkRows([answeredApproval]), []);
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
    label: 'Approval',
    question: 'Send it',
    touches: ['Send it'],
  });
});

test('nothing said and nothing arriving is the empty conversation', () => {
  assert.equal(talkEmpty(talkRows([])), true);
  assert.equal(talkEmpty(talkRows([said])), false);
  assert.equal(talkEmpty(talkRows([], { s: 'still talking' })), false);
});
