import assert from 'node:assert/strict';
import test from 'node:test';

/*
 * An account switch used to turn the client error recorder off for the rest of the session.
 *
 * `setFeedbackErrorOwner` set a sticky `switchedOwner` flag the first time the owner changed
 * between two ids, `recordFeedbackError` returned early on it and `feedbackErrorsAvailable()`
 * reported false. Nothing in the app cleared it, so one sign-out and sign-in as another person -
 * or one switch between two accounts - stopped every client error from being recorded until the
 * page was reloaded, and nothing told the owner to reload. The clear that already runs on every
 * owner change (`entries.length = 0`) is what stops the previous owner's errors being attributed
 * to the next one; the flag added no protection to that, only silence after it.
 */
const recorder = () => import('../src/web/lib/feedback-errors');

test('an error raised before a switch does not follow the owner across it', async () => {
  const { feedbackErrorsSnapshot, recordFeedbackError, setFeedbackErrorOwner } = await recorder();
  setFeedbackErrorOwner(null);
  setFeedbackErrorOwner('owner-a');
  recordFeedbackError('error', new TypeError('raised under owner-a'));
  assert.equal(feedbackErrorsSnapshot().length, 1);
  setFeedbackErrorOwner('owner-b');
  assert.deepEqual(feedbackErrorsSnapshot(), [], "the previous owner's errors are cleared");
});

test('an error raised after a switch is recorded under the new owner', async () => {
  const { feedbackErrorsSnapshot, recordFeedbackError, setFeedbackErrorOwner } = await recorder();
  setFeedbackErrorOwner(null);
  setFeedbackErrorOwner('owner-a');
  setFeedbackErrorOwner('owner-b');
  recordFeedbackError('error', new TypeError('raised under owner-b'));
  const snapshot = feedbackErrorsSnapshot();
  assert.equal(snapshot.length, 1, 'the new owner keeps reporting after the switch');
  assert.match(snapshot[0].message, /raised under owner-b/);
});

test('the recorder is available again once a switch has happened', async () => {
  const { feedbackErrorsAvailable, setFeedbackErrorOwner } = await recorder();
  setFeedbackErrorOwner(null);
  setFeedbackErrorOwner('owner-a');
  setFeedbackErrorOwner('owner-b');
  assert.equal(feedbackErrorsAvailable(), true, 'a switched session still has errors to report');
});

test('no owner at all is still no recorder', async () => {
  const {
    feedbackErrorsAvailable,
    feedbackErrorsSnapshot,
    recordFeedbackError,
    setFeedbackErrorOwner,
  } = await recorder();
  setFeedbackErrorOwner(null);
  recordFeedbackError('error', new TypeError('nobody to report it to'));
  assert.deepEqual(feedbackErrorsSnapshot(), []);
  assert.equal(feedbackErrorsAvailable(), false);
});
