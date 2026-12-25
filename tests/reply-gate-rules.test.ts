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
  '- main is green',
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

test('a reply that repeats the shape of the one before it is refused', () => {
  const gate = createReplyGate();
  gate.record('github', '{"merged":true}');
  assert.equal(gate.check(report, true), report);
  assert.throws(
    () => gate.check(otherReport, true, true),
    (error: unknown) =>
      error instanceof ReplyNotVerified &&
      /repeats the shape of the one before it/.test(error.feedback),
  );
});

test('the same words in another shape go out', () => {
  const gate = createReplyGate();
  gate.record('github', '{"merged":true}');
  assert.equal(gate.check(report, true), report);
  assert.equal(gate.check(prose, true), prose);
});

test('a finished state with nothing recorded behind it is refused', () => {
  const gate = createReplyGate();
  assert.throws(
    () => gate.check('Merged all three.', true, true),
    (error: unknown) =>
      error instanceof ReplyNotVerified && /no result to prove it/.test(error.feedback),
  );
});

test('the same claim goes out once the turn recorded what it produced', () => {
  const gate = createReplyGate();
  gate.record('github', '{"sha":"3ffdbfd9"}');
  assert.equal(gate.check('Merged all three.', true), 'Merged all three.');
});

test('a message that ends the turn is not failed for it', () => {
  const gate = createReplyGate();
  assert.equal(gate.check('Merged all three.', true, false), 'Merged all three.');
});

test('a sentence that claims nothing is not held to evidence', () => {
  const gate = createReplyGate();
  assert.equal(gate.check('The check is still running.', true), 'The check is still running.');
});

test('a reply in the wrong script for the requested locale is refused, then clears', () => {
  const gate = createReplyGate(2, 'ar');
  const english = 'The weather outside is calm and the road ahead looks clear today.';
  assert.throws(
    () => gate.check(english, true, true),
    (error: unknown) =>
      error instanceof ReplyNotVerified && /requested in ar/.test(error.feedback),
  );
  gate.setRequestedLocale(undefined);
  assert.equal(gate.check(english, true, true), english);
});

test('a reply in the requested locale goes out, and a short one fails open', () => {
  const gate = createReplyGate();
  gate.setRequestedLocale('ar');
  const arabic = 'الجو في الخارج هادئ والطريق أمامنا واضح اليوم تماما.';
  assert.equal(gate.check(arabic, true, true), arabic);
  assert.equal(gate.check('OK', true, true), 'OK');
});
