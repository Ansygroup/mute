import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { deferredReply } from '../src/shared/deferred-reply.ts';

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

// The cap and the session ceiling are decisions the runtime already made, so the turn record
// Reads the cause they hand it instead of matching the words of the reply: the capped sentence
// Also says "I will carry on from here", which is a promise, and matching text put five
// Production turns (measured 2026-12-15) in the wrong class.
test('the turn record fails a turn the runtime stopped, before reading its words', async () => {
  const thread = await readFile(new URL('../src/server/thread.ts', import.meta.url), 'utf8');
  const stopsEarly = thread.indexOf('result.status === \'succeeded\' && result.incomplete');
  const promises = thread.indexOf("deferredReply(result.spokenReply ?? '')");
  assert.ok(stopsEarly > 0, 'the turn record reads the runtime’s own cause');
  assert.ok(promises > stopsEarly, 'the named cause is recorded before the reply is read');
  assert.doesNotMatch(thread, /unfinishedReply/);
});
