import assert from 'node:assert/strict';
import test from 'node:test';

import { unverifiedClaimLine, unverifiedClaimView } from '../src/shared/unverified-claim.ts';

// The turn row keeps the claims a reply could not stand behind. Nothing read them, so the owner saw
// A vaguer sentence than the record held. These are the two shapes that record is stored in.

test('the stored claim is read into its claims and tool call count', () => {
  assert.deepEqual(
    unverifiedClaimView(
      JSON.stringify({ claims: ['sent the email', 'deleted the draft'], toolCalls: 3 }),
    ),
    { claims: ['sent the email', 'deleted the draft'], toolCalls: 3 },
  );
  assert.deepEqual(unverifiedClaimView(JSON.stringify({ claims: ['uploaded report.pdf'] })), {
    claims: ['uploaded report.pdf'],
  });
});

// The record holds two kinds with a non-empty claims array, and only one of them is a claim. A
// gave-up row is the turn admitting it did not do the work, and it has its own sentence in the
// turn's event line: read as a claim it would replace that sentence and re-say the admission.
test('a gave-up row is not a claim, and comes back as nothing', () => {
  assert.equal(
    unverifiedClaimView(
      JSON.stringify({ kind: 'gave-up', claims: ['could not reach the API'], toolCalls: 1 }),
    ),
    undefined,
  );
  assert.deepEqual(
    unverifiedClaimView(
      JSON.stringify({ kind: 'claim', claims: ['sent the email'], toolCalls: 1 }),
    ),
    { claims: ['sent the email'], toolCalls: 1 },
  );
});

test('a row written before the object shape still shows its sentence', () => {
  assert.deepEqual(unverifiedClaimView('the reply named a file that is not there'), {
    claims: ['the reply named a file that is not there'],
  });
});

test('nothing to say stays nothing: empty, missing and malformed rows are dropped', () => {
  assert.equal(unverifiedClaimView(null), undefined);
  assert.equal(unverifiedClaimView(''), undefined);
  assert.equal(unverifiedClaimView('   '), undefined);
  assert.equal(unverifiedClaimView(JSON.stringify({ claims: [] })), undefined);
  assert.equal(unverifiedClaimView(JSON.stringify({ claims: ['  '] })), undefined);
  assert.equal(unverifiedClaimView(JSON.stringify({ toolCalls: 2 })), undefined);
  assert.equal(unverifiedClaimView(JSON.stringify('a bare string')), undefined);
  assert.equal(unverifiedClaimView(7), undefined);
});

test('the line names every claim, so the message is not vaguer than the record', () => {
  assert.equal(
    unverifiedClaimLine({ claims: ['sent the email', 'deleted the draft'], toolCalls: 3 }),
    'Finished without a confirmed action: sent the email; deleted the draft.',
  );
  assert.equal(
    unverifiedClaimLine({ claims: ['uploaded report.pdf'] }),
    'Finished without a confirmed action: uploaded report.pdf.',
  );
});
