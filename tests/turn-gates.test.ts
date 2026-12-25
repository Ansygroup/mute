import assert from 'node:assert/strict';
import test from 'node:test';
import { createReplyGate } from '../src/server/reply-gate.ts';
import { askDontGuess, claimedNumbers, jobStatus } from '../src/shared/turn-gates.ts';

/*
 * Two of the five gates act before a call runs rather than before a reply leaves, so they are held
 * here rather than through the reply gate: a command that already failed the same way twice, and a
 * call filled with a placeholder where a value belongs. The guard rails are here too, because a
 * number gate that reads a pull-request number as a count would refuse half of a status report.
 */
test('a placeholder where a value belongs stops the call', () => {
  assert.match(askDontGuess({ to: '<owner email>' }) ?? '', /placeholder/);
  assert.match(askDontGuess({ ship_to: 'TBD' }) ?? '', /placeholder/);
});

test('a real value in the same field goes through', () => {
  assert.equal(askDontGuess({ to: 'dana@corp.example', qty: 2 }), undefined);
  // A documentation domain is a real address a harness or a person can name, not a placeholder.
  assert.equal(askDontGuess({ url: 'https://example.com/pricing' }), undefined);
});

test('a command or a sentence is not a field the turn has to fill', () => {
  assert.equal(askDontGuess({ command: 'cat <file>', text: 'Use <name> here.' }), undefined);
});

test('a reference number and a date are not claims', () => {
  assert.deepEqual(claimedNumbers('- #242 landed\n- #244 landed\n- at 09:30 on 2026-12-25'), []);
});

test('a duration is not a claim', () => {
  assert.deepEqual(claimedNumbers('I will check again in 5 minutes.'), []);
});

test('a count of records and an amount are claims', () => {
  assert.deepEqual(claimedNumbers('1,412 rows were written.'), ['1,412']);
  assert.deepEqual(claimedNumbers('The invoice is 1,412.00 EGP.'), ['1,412.00']);
  assert.deepEqual(claimedNumbers('Invoice 4471 needs a refund.'), ['4471']);
});

/*
 * The gate most likely to be turned off is the number one, so it is held to ordinary talk. Every
 * reply below is a sentence a real turn produces, and every one of them carries a digit: a date, a
 * clock time, a duration, a version, a port, a phone number, a step, a plain figure. None of them
 * is a claim about what the turn produced, so none may be refused. A rule that took every numeral
 * refused ten of these when it was first written, which is why the list is a test.
 */
const ordinary = [
  'I will check again in 3 minutes.',
  'The next run starts at 09:30.',
  'The window closes on 2026-12-25.',
  'Node 22 is what this box runs.',
  'Version 2.4.1 is installed.',
  'That is step 2 of 5.',
  'Your order #1234 shipped.',
  'Call me on +20 110 229 9394.',
  'The meeting is at 18:00 in room 4.',
  'I read the 3 files you sent.',
  'It failed twice, on line 42.',
  'PR 1348 is still open.',
  'The build took 4 minutes.',
  'There are 2 ways to do it.',
  'Use port 3000.',
  'It is 30% faster than before.',
  'Step 1: open the page.',
  'The 3rd attempt worked.',
  'I will wait 10 seconds.',
  '2026 was a long year.',
  'Your balance is 0.00.',
  'The file is 12 KB.',
  'Send it at 9 am.',
  'I can do it in 2 hours.',
];

test('no ordinary reply is refused for the numbers in it', async () => {
  for (const reply of ordinary) {
    const gate = createReplyGate();
    gate.record('bash', 'INV-1  1,240.00  paid', 'invoice list --paid');
    assert.equal(await gate.check(reply, true, true), reply, reply);
  }
});

test('a row with no status is absent, not passing', () => {
  assert.equal(jobStatus([{ tool: 'github', output: '{"jobs":[]}' }]), 'absent');
  assert.equal(jobStatus([{ tool: 'github', output: '{"conclusion":"success"}' }]), 'pass');
  assert.equal(jobStatus([{ tool: 'github', output: '{"conclusion":"failure"}' }]), 'not-pass');
});
