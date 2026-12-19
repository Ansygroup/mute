import assert from 'node:assert/strict';
import test from 'node:test';
import { providerErrorInReply } from '../src/server/free-tier/reply-error.ts';

// A 200 with the failure inside the reply is the failure this exists for: Arena's bridge answers a
// Rejected reCAPTCHA as a normal completion whose whole text is `[Error: Arena API returned 403]`,
// With finish_reason stop. Counting that as an answer hands the owner an HTTP code as if it were a
// Reply, and spends the free tier's one call doing it.

test('an error written as the whole reply is a provider failure, not an answer', () => {
  assert.equal(
    providerErrorInReply('[Error: Arena API returned 403]'),
    '[Error: Arena API returned 403]',
  );
  assert.equal(
    providerErrorInReply('  [Error: upstream refused the request]  '),
    '[Error: upstream refused the request]',
  );
  assert.equal(providerErrorInReply('{"error":{"message":"quota exceeded"}}') !== null, true);
  assert.equal(providerErrorInReply('Error: the model is unavailable') !== null, true);
});

test('a real answer is never taken for an error, even when it talks about one', () => {
  assert.equal(providerErrorInReply('Your build failed with Error: ENOENT in src/index.ts.'), null);
  assert.equal(
    providerErrorInReply(
      'The provider answered [Error: Arena API returned 403] and then the retry worked, so here is the summary you asked for.',
    ),
    null,
  );
  assert.equal(providerErrorInReply(''), null);
});

test('a long reply is an answer even when it opens like an error', () => {
  const long = `Error: ${'x'.repeat(600)}`;
  assert.equal(providerErrorInReply(long), null);
});
