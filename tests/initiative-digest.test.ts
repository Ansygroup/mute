import assert from 'node:assert/strict';
import test from 'node:test';
import {
  composeDigest,
  linesPerItem,
  unansweredLimit,
  type DigestItem,
} from '../src/server/initiative-digest.ts';

// C3: the digest and its caps. A quiet day says nothing; a material item says one thing; the same
// Item twice in a day says nothing the second time; and after two unanswered digests the third is
// Held while the work behind it carries on.

const at = Date.parse('2026-12-17T08:00:00.000Z');
const item = (overrides: Partial<DigestItem> = {}): DigestItem => ({
  watcher: 'unfinished-turn',
  key: 'thread:1',
  title: 'A turn ended unfinished',
  lines: ['the promise was "try again later"'],
  ...overrides,
});

test('a day with nothing material sends nothing', () => {
  const decision = composeDigest({ now: at, lastDigestAt: null, unansweredDigests: 0, items: [] });
  assert.deepEqual(decision, { send: false, reason: 'nothing-material' });
});

test('an item with no lines is not material either', () => {
  const decision = composeDigest({
    now: at,
    lastDigestAt: null,
    unansweredDigests: 0,
    items: [item({ lines: [] })],
  });
  assert.equal(decision.send, false);
  assert.equal(decision.reason, 'nothing-material');
});

test('one material item sends exactly one digest', () => {
  const decision = composeDigest({
    now: at,
    lastDigestAt: null,
    unansweredDigests: 0,
    items: [item()],
  });
  assert.equal(decision.send, true);
  assert.equal(decision.reason, 'send');
  assert.match(String(decision.text), /A turn ended unfinished/);
  assert.match(String(decision.text), /try again later/);
});

test('the same item later the same day sends nothing', () => {
  const first = composeDigest({
    now: at,
    lastDigestAt: null,
    unansweredDigests: 0,
    items: [item()],
  });
  assert.equal(first.send, true);
  const second = composeDigest({
    now: at + 60 * 60_000,
    lastDigestAt: at,
    unansweredDigests: 0,
    items: [item()],
  });
  assert.deepEqual(second, { send: false, reason: 'already-today' });
});

test('three lines per item, and the fourth is cut rather than padded', () => {
  const decision = composeDigest({
    now: at,
    lastDigestAt: null,
    unansweredDigests: 0,
    items: [item({ lines: ['one', 'two', 'three', 'four'] })],
  });
  const text = String(decision.text);
  assert.match(text, /- one/);
  assert.match(text, /- three/);
  assert.doesNotMatch(text, /- four/);
  assert.equal(text.split('\n').filter((line) => line.startsWith('- ')).length, linesPerItem);
});

test('after two unanswered digests the third is held, and the reason says so', () => {
  const decision = composeDigest({
    now: at,
    lastDigestAt: at - 25 * 60 * 60_000,
    unansweredDigests: unansweredLimit,
    items: [item()],
  });
  assert.deepEqual(decision, { send: false, reason: 'unanswered' });
});

test('a spent slice shows the queue rather than hiding it', () => {
  const decision = composeDigest({
    now: at,
    lastDigestAt: null,
    unansweredDigests: 0,
    waiting: 4,
    items: [item()],
  });
  assert.equal(decision.send, true);
  assert.match(String(decision.text), /4 more waiting behind today's limit\./);
});
