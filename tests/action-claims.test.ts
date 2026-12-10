import assert from 'node:assert/strict';
import test from 'node:test';

import { claimedActions } from '../src/shared/action-claims.ts';

test('the false receipt the critic found is caught', () => {
  const text = 'Expense logged: 45 EGP for coffee (today). Total spent so far: 45 EGP.';
  const claims = claimedActions(text);
  assert.equal(claims.length, 1);
  assert.match(claims[0], /Expense logged/);
});

test('a claim in the first person is caught', () => {
  assert.equal(claimedActions("I've saved the file to your Downloads.").length, 1);
  assert.equal(claimedActions('Sent the email to Dana.').length, 1);
  assert.equal(claimedActions('Your reminder is set for 18:00.').length, 1);
});

test('an explanation with no action is not a claim', () => {
  assert.deepEqual(claimedActions('Here is how to log an expense in Mute.'), []);
  assert.deepEqual(claimedActions('The page loaded in 400 ms.'), []);
  assert.deepEqual(claimedActions('Expenses are stored in a JSONL file.'), []);
});

test('plans, denials and failures are not claims', () => {
  assert.deepEqual(claimedActions('I will send it tomorrow morning.'), []);
  assert.deepEqual(claimedActions('I did not save anything.'), []);
  assert.deepEqual(claimedActions("I couldn't send the email, so nothing went out."), []);
  assert.deepEqual(claimedActions('Nothing was written.'), []);
  assert.deepEqual(claimedActions('To add an expense, run the add command.'), []);
});

test('when in doubt it matches', () => {
  assert.equal(claimedActions('Updated.').length, 1);
  assert.equal(claimedActions('Booking confirmed for Thursday.').length, 1);
});
