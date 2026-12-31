import assert from 'node:assert/strict';
import test from 'node:test';
import {
  blockedSignature,
  questionAgainSentence,
  questionGrant,
  questionHistory,
  type BlockedCall,
} from '../src/shared/question-grant.ts';

const send = (to: string): BlockedCall => ({
  tool: 'send_email',
  target: to,
  args: { to, subject: 'hi' },
});
const book = (id: string): BlockedCall => ({ tool: 'book', target: id, args: { id } });

test('one refused call is what the answer authorizes, and it is that call', () => {
  const call = send('ada@example.com');
  assert.deepEqual(questionGrant({ blocked: [call] }), { kind: 'grant', call });
});

test('two refused calls authorize neither, so nothing is spent on a guess', () => {
  assert.deepEqual(questionGrant({ blocked: [send('ada@example.com'), book('t-1')] }), {
    kind: 'none',
  });
});

test('no refused call authorizes nothing', () => {
  assert.deepEqual(questionGrant({ blocked: [] }), { kind: 'none' });
});

test('the same question asked again ends the turn instead of looping', () => {
  const blocked = [send('ada@example.com'), book('t-1')];
  const first = questionGrant({ blocked });
  assert.equal(first.kind, 'none');
  const second = questionGrant({ blocked, previousSignature: blockedSignature(blocked) });
  assert.equal(second.kind, 'again');
});

test('one refused call asked twice is also a loop, and is not granted twice', () => {
  const blocked = [send('ada@example.com')];
  const second = questionGrant({ blocked, previousSignature: blockedSignature(blocked) });
  assert.equal(second.kind, 'again');
});

test('a different set of refused calls is a new question, not a loop', () => {
  const before = [send('ada@example.com'), book('t-1')];
  const after = [send('ada@example.com'), book('t-2')];
  assert.deepEqual(questionGrant({ blocked: after, previousSignature: blockedSignature(before) }), {
    kind: 'none',
  });
});

test('the signature does not depend on the order the calls were refused in', () => {
  const a = send('ada@example.com');
  const b = book('t-1');
  assert.equal(blockedSignature([a, b]), blockedSignature([b, a]));
});

test('a model that alternates is caught on the round where the set comes back', () => {
  const both = [send('ada@example.com'), book('t-1')];
  const one = [send('ada@example.com')];
  const first = questionGrant({ blocked: both });
  assert.equal(first.kind, 'none');
  const history = questionHistory(null, both);
  /* The answer to the first question resumes the turn with the same two calls refused. */
  const second = questionGrant({
    blocked: one,
    previousSignature: blockedSignature(both),
    history,
  });
  assert.deepEqual(second, { kind: 'grant', call: one[0] });
  const wider = questionHistory(history, one);
  /* Then it refuses both again: same set as the first question, and exact-match never sees it. */
  const third = questionGrant({
    blocked: both,
    previousSignature: blockedSignature(one),
    history: wider,
  });
  assert.equal(third.kind, 'again');
});

test('a set nobody has asked about is still a question, not a loop', () => {
  const both = [send('ada@example.com'), book('t-1')];
  const narrowed = [book('t-1')];
  const history = questionHistory(null, both);
  assert.deepEqual(questionGrant({ blocked: narrowed, history }), {
    kind: 'grant',
    call: narrowed[0],
  });
});

test('the history keeps every set once, and never repeats one', () => {
  const both = [send('ada@example.com'), book('t-1')];
  const one = [send('ada@example.com')];
  const first = questionHistory(null, both);
  const second = questionHistory(first, one);
  assert.equal(second, `${blockedSignature(both)}\u001e${blockedSignature(one)}`);
  assert.equal(questionHistory(second, both), second);
});

test('the sentence the person reads names what happened and what to do', () => {
  assert.match(questionAgainSentence, /same question twice/);
  assert.match(questionAgainSentence, /one at a time/);
});
