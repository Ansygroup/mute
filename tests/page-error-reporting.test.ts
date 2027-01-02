import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createPageErrorReporter,
  describeThrown,
  PAGE_ERROR_REPEAT_MS,
  PAGE_ERROR_REPORT_LIMIT,
} from '../src/web/lib/page-error-reporting';

/*
 * An error boundary sees only what is thrown while React renders. A throw in an effect, a handler or
 * an async callback reaches `window.onerror`, and that route ended in a recorder that returns early
 * with no owner id - so on a first run with no session a page could throw and leave nothing anywhere.
 * These pin the second route: it reports, it does not flood, and it says something for a rejection
 * that is not an Error.
 */

test('the first throw is reported and an identical one inside the window is not', () => {
  const sent: { message: string; component?: string | null }[] = [];
  const report = createPageErrorReporter((detail) => sent.push(detail));
  assert.equal(report({ message: 'boom' }, 1_000), true);
  assert.equal(report({ message: 'boom' }, 1_000 + PAGE_ERROR_REPEAT_MS - 1), false);
  assert.equal(sent.length, 1);
  assert.equal(report({ message: 'boom' }, 1_000 + PAGE_ERROR_REPEAT_MS), true);
  assert.equal(sent.length, 2);
  // A different message is a different fault, reported on its own.
  assert.equal(report({ message: 'other' }, 1_001), true);
  assert.equal(sent.length, 3);
});

test('a page that throws in a loop stops at the session cap', () => {
  const sent: string[] = [];
  const report = createPageErrorReporter((detail) => sent.push(detail.message));
  for (let index = 0; index < PAGE_ERROR_REPORT_LIMIT + 5; index += 1)
    report({ message: `error ${index}` }, index * (PAGE_ERROR_REPEAT_MS + 1));
  assert.equal(sent.length, PAGE_ERROR_REPORT_LIMIT);
});

test('a rejection that is not an Error still says what happened', () => {
  assert.deepEqual(describeThrown('the request failed'), {
    message: 'the request failed',
    component: null,
  });
  assert.deepEqual(describeThrown(undefined), { message: 'Unknown error', component: null });
  assert.deepEqual(describeThrown({ code: 500 }), { message: 'Unknown error', component: null });
  const error = new TypeError("Cannot read properties of undefined (reading 'trim')");
  const described = describeThrown(error, 'AccountSettings');
  assert.equal(described.message, error.message);
  assert.equal(described.component, 'AccountSettings');
  assert.match(String(described.stack), /TypeError/);
});

test('the recorder the window listeners already called keeps nothing without an owner', async () => {
  // This is the gap the reporter closes, asserted rather than described: `recordFeedbackError`
  // returns early until a session's owner id exists, and a first run with no backend never sets one.
  const { feedbackErrorsSnapshot, recordFeedbackError, setFeedbackErrorOwner } =
    await import('../src/web/lib/feedback-errors');
  setFeedbackErrorOwner(null);
  recordFeedbackError('error', new TypeError('boom'));
  assert.deepEqual(feedbackErrorsSnapshot(), []);
  setFeedbackErrorOwner('owner-1');
  recordFeedbackError('error', new TypeError('boom'));
  assert.equal(feedbackErrorsSnapshot().length, 1);
});
