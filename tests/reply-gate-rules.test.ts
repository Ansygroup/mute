import assert from 'node:assert/strict';
import test from 'node:test';
import { createReplyGate, ReplyNotVerified } from '../src/server/reply-gate.ts';

/*
 * The rules have to hold at the point a message leaves, not only in a unit
 * test: a reply that repeats the shape of the one before it, and a reply that
 * says something is finished with nothing recorded behind it, are both refused
 * here, before the owner sees them.
 */
const prose = 'The three pull requests are on main and the last check is running now.';
const report = [
  '- main is level with the branch',
  '- #242 landed',
  '- #243 landed',
  '- #244 landed',
  '- the next check starts on the merge',
].join('\n');
const otherReport = [
  '- the failing job is the browser suite',
  '- it failed once before',
  '- the rebind is in place now',
  '- the next run decides',
  '- nothing else is open',
].join('\n');

test('a reply that repeats the shape of the one before it is refused', async () => {
  const gate = createReplyGate();
  gate.record('github', '{"merged":true}');
  assert.equal(await gate.check(report, true), report);
  await assert.rejects(
    gate.check(otherReport, true, true),
    (error: unknown) =>
      error instanceof ReplyNotVerified &&
      /repeats the shape of the one before it/.test(error.feedback),
  );
});

test('the same words in another shape go out', async () => {
  const gate = createReplyGate();
  gate.record('github', '{"merged":true}');
  assert.equal(await gate.check(report, true), report);
  assert.equal(await gate.check(prose, true), prose);
});

test('a finished state with nothing recorded behind it is refused', async () => {
  const gate = createReplyGate();
  await assert.rejects(
    gate.check('Merged all three.', true, true),
    (error: unknown) =>
      error instanceof ReplyNotVerified && /no result to prove it/.test(error.feedback),
  );
});

test('the same claim goes out once the turn recorded what it produced', async () => {
  const gate = createReplyGate();
  gate.record('github', '{"sha":"3ffdbfd9"}');
  assert.equal(await gate.check('Merged all three.', true), 'Merged all three.');
});

test('a message that ends the turn is not failed for it', async () => {
  const gate = createReplyGate();
  assert.equal(await gate.check('Merged all three.', true, false), 'Merged all three.');
});

/*
 * The three gates tonight's false greens taught. Each one holds the sentence that was said to the
 * owner as fact, and each goes red when its rule is removed.
 */
test('a job called green with no status behind it is refused', async () => {
  const gate = createReplyGate();
  gate.record('github', '{"jobs":[]}');
  await assert.rejects(
    gate.check('The check is green.', true, true),
    (error: unknown) =>
      error instanceof ReplyNotVerified &&
      /has no status in anything the turn recorded/.test(error.feedback),
  );
});

test('the same job goes out once the recorded row carries its status', async () => {
  const gate = createReplyGate();
  gate.record('github', '{"conclusion":"success"}');
  assert.equal(await gate.check('The check is green.', true), 'The check is green.');
});

test('a verification with no command behind it is refused', async () => {
  const gate = createReplyGate();
  gate.record('github', '{"merged":true}');
  await assert.rejects(
    gate.check('All 12 tests pass.', true, true),
    (error: unknown) =>
      error instanceof ReplyNotVerified &&
      /no command in this turn recorded what it printed/.test(error.feedback),
  );
});

test('the same words go out once the row carries the command and its output', async () => {
  const gate = createReplyGate();
  gate.record('bash', 'ok 12 - all tests pass', 'pnpm test');
  assert.equal(await gate.check('All 12 tests pass.', true), 'All 12 tests pass.');
});

test('a count of records the turn never produced is refused', async () => {
  const gate = createReplyGate();
  gate.record('bash', 'INV-1  1,240.00  paid', 'invoice list --paid');
  await assert.rejects(
    gate.check('1,412 rows were written.', true, true),
    (error: unknown) =>
      error instanceof ReplyNotVerified &&
      /do not come from anything this turn recorded: 1,412/.test(error.feedback),
  );
});

test('an amount the turn never produced is refused', async () => {
  const gate = createReplyGate();
  gate.record('bash', 'INV-1  1,240.00  paid', 'invoice list --paid');
  await assert.rejects(
    gate.check('The refund is 4,500.00 EGP.', true, true),
    (error: unknown) => error instanceof ReplyNotVerified && /4,500\.00/.test(error.feedback),
  );
});

test('the number the row carries goes out', async () => {
  const gate = createReplyGate();
  gate.record('bash', '9 records were written', 'records list');
  assert.equal(await gate.check('9 records were written.', true), '9 records were written.');
});

test('a sentence that claims nothing is not held to evidence', async () => {
  const gate = createReplyGate();
  assert.equal(
    await gate.check('The check is still running.', true),
    'The check is still running.',
  );
});
