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
