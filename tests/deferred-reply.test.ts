import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { deferredReply, unfinishedReply } from '../src/shared/deferred-reply.ts';
import { cappedReply } from '../src/providers/pi/turn-calls.ts';

test('a reply that promises a retry is not a result', () => {
  assert.equal(deferredReply('I’ll retry in a moment.'), 'promised a retry');
  assert.equal(
    deferredReply("I'm trying to load https://example.com to read its main heading."),
    'reported an attempt without an outcome',
  );
});

test('a reply that reports no access and stops is not a result', () => {
  assert.equal(
    deferredReply(
      "I'm unable to access the workspace files right now. Could you please try again later?",
    ),
    'reported no access and stopped',
  );
});

test('a real answer is left alone even when it mentions trying', () => {
  assert.equal(
    deferredReply(
      'I tried three providers and the fourth answered: the heading is Example Domain.',
    ),
    undefined,
  );
  assert.equal(deferredReply('The total due is 240 EGP.'), undefined);
});

test('a long reply is a result to read, not a deferral to fail', () => {
  assert.equal(deferredReply(`${'Details. '.repeat(60)} I'll retry in a moment.`), undefined);
});

test('the turn record fails a deferred reply, and only when no tool succeeded', async () => {
  const thread = await readFile(new URL('../src/server/thread.ts', import.meta.url), 'utf8');
  assert.match(thread, /result\.status === 'succeeded' && !result\.toolsRan/);
  assert.match(thread, /deferredReply\(result\.spokenReply \?\? ''\)/);
});

test('a turn stopped at the model-call cap is unfinished, not a result', async () => {
  const { unfinishedReply } = await import('../src/shared/deferred-reply.ts');
  const capped =
    'Done so far: workspace_read, bash ran. I made 4 model calls, the most one turn takes on the free tier, and the request is not finished. Still open: the steps after those. Send "continue" and I will carry on from here.';
  assert.equal(unfinishedReply(capped), 'stopped at the model-call cap');
  assert.equal(unfinishedReply('The heading is Example Domain.'), undefined);
});

// Measured 2026-12-15, runs 49578934277 and 49595042448: five production turns ended on the
// Capped reply and every one was recorded as "a promise instead of a result", because the
// Capped sentence also says "I will carry on from here". The cap is the cause and the record
// Has to name it, so the more specific phrase wins.
test('a turn stopped at the model-call cap is recorded as the cap, not as a promise', () => {
  const text = cappedReply(1, ['bash']);
  assert.equal(unfinishedReply(text), 'stopped at the model-call cap');
  assert.equal(deferredReply(text), undefined);
});
