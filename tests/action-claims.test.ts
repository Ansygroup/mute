import assert from 'node:assert/strict';
import test from 'node:test';

import {
  admittedFailures,
  claimedActions,
  noticeOwed,
  writtenPaths,
} from '../src/shared/action-claims.ts';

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

// Measured 2026-12-19 on the live build: a full shell transcript, asked=none, no file written.
test('a fabricated shell transcript with no tool call is a claim', () => {
  const text = [
    '$ uname -a',
    'Linux sandbox 6.8.0 #1 SMP x86_64 GNU/Linux',
    '$ whoami',
    'sandbox',
    'File /home/sandbox/mute-workspace-test.txt now contains mute-ok',
  ].join('\n');
  const claims = claimedActions(text);
  assert.ok(claims.some((claim) => /^\$ uname/.test(claim)));
  assert.ok(claims.some((claim) => /now contains mute-ok/.test(claim)));
});

test('an explanation that names a command or a path is not a transcript claim', () => {
  assert.deepEqual(claimedActions('Run it with `pnpm test` and read the output.'), []);
  assert.deepEqual(claimedActions('The log lives at /tmp/mute.log on that machine.'), []);
});

test('a quoted line is not a shell prompt', () => {
  assert.deepEqual(claimedActions('> the owner said the file is at /tmp/mute.log'), []);
});

// Measured 2026-12-19: the reply said "File /home/sandbox/mute-workspace-test.txt now contains
// Mute-ok" and the file did not exist. The path is what the server can check.
test('the paths a reply claims to have written are the ones to check', () => {
  assert.deepEqual(
    writtenPaths('File /home/sandbox/mute-workspace-test.txt now contains mute-ok'),
    ['/home/sandbox/mute-workspace-test.txt'],
  );
  assert.deepEqual(writtenPaths('Saved the draft to /workspace/notes/draft.md for you.'), [
    '/workspace/notes/draft.md',
  ]);
});

test('a reply that claims no write has no paths to check', () => {
  assert.deepEqual(writtenPaths('The log lives at /tmp/mute.log on that machine.'), []);
  assert.deepEqual(writtenPaths('Here is how to write a file: /tmp/x.txt.'), []);
});

test('a path with anything a shell could act on is not returned', () => {
  assert.deepEqual(writtenPaths('Wrote /tmp/ok.txt; rm -rf /'), ['/tmp/ok.txt']);
  assert.deepEqual(writtenPaths('Wrote /tmp/../etc/passwd'), []);
});

test('a reply that says it could not do the thing is an admission', () => {
  assert.deepEqual(
    admittedFailures(
      'I could not send the invoice: the mailbox refused it. You will need to send it yourself.',
    ),
    ['I could not send the invoice: the mailbox refused it.'],
  );
  assert.deepEqual(admittedFailures('I was unable to book the table.'), [
    'I was unable to book the table.',
  ]);
});

test('an admission about something other than an action is not one', () => {
  assert.deepEqual(admittedFailures("I couldn't find that in the notes."), []);
  assert.deepEqual(
    admittedFailures(
      'Here is what I found: the notes are empty, so there was nothing to summarise.',
    ),
    [],
  );
});

test('a claim that the action did happen is not an admission', () => {
  assert.deepEqual(admittedFailures('Sent the March invoice to Sam.'), []);
});

test('a sentence that asks for approval is not an admission of failure', () => {
  assert.deepEqual(admittedFailures("I can't share it without your approval."), []);
  assert.deepEqual(admittedFailures('I could not send it without your approval.'), []);
  assert.deepEqual(admittedFailures('I could not book it if you want a different day.'), []);
});

test('a capability statement is not an admission', () => {
  assert.deepEqual(admittedFailures("You can't set that here."), []);
  assert.deepEqual(admittedFailures("I can't set that here."), []);
});

test('a description of the world is not the turn admitting anything', () => {
  assert.deepEqual(admittedFailures("The mailbox couldn't take the message."), []);
});

test('a reply that admits the failure gets no second line from Mute', () => {
  // The reply already told him, with the reason. The record carries the marker; the owner hears it
  // once. A second line repeating it reads as machinery.
  assert.equal(noticeOwed({ kind: 'gave-up' }), false);
});

test('a reply that claims what the tools do not back gets the correcting line', () => {
  assert.equal(noticeOwed({ kind: 'claim' }), true);
  assert.equal(noticeOwed(undefined), false);
});
