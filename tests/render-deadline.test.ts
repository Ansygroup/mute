import assert from 'node:assert/strict';
import test from 'node:test';
import {
  RENDER_CAP_MS,
  RENDER_GRACE_MS,
  renderFailureMessage,
  renderVerdict,
  startupRecordLine,
} from '../desktop/main/render-deadline.mjs';

// The 2026-12-25 red run: the same steps took 7.0 s to reach a listening service on a green run and
// 26.3 s on a red one, and the window had a flat 30 seconds from creation regardless. It gave up,
// destroyed the first screen and left an overlay whose only control was Try again. These are the
// rules that replace that, stated as arithmetic so they can be checked without a runner.

test('a slow start is waited out while the service has not answered', () => {
  const openedAt = 0;
  // 26.3 seconds in, the service still has not answered: this is the red run's moment, and the old
  // rule failed here.
  const verdict = renderVerdict({ listened: false, openedAt, now: 26_300 });
  assert.equal(verdict.verdict, 'wait');
  assert.equal(verdict.waitedMs, 26_300);
});

test('the grace period starts when the service answers, not when the window opened', () => {
  const openedAt = 0;
  const listeningAt = 26_300;
  assert.equal(
    renderVerdict({ listened: true, listeningAt, openedAt, now: 26_300 }).verdict,
    'wait',
  );
  assert.equal(
    renderVerdict({ listened: true, listeningAt, openedAt, now: 26_300 + RENDER_GRACE_MS - 1 })
      .verdict,
    'wait',
  );
  const late = renderVerdict({
    listened: true,
    listeningAt,
    openedAt,
    now: 26_300 + RENDER_GRACE_MS,
  });
  assert.equal(late.verdict, 'fail');
  assert.equal(late.listened, true);
  assert.equal(late.sinceListeningMs, RENDER_GRACE_MS);
});

test('a machine that never answers still fails rather than waiting for ever', () => {
  const verdict = renderVerdict({ listened: false, openedAt: 0, now: RENDER_CAP_MS });
  assert.equal(verdict.verdict, 'fail');
  assert.equal(verdict.listened, false);
});

test('a service that answers immediately keeps the full grace period', () => {
  assert.equal(
    renderVerdict({ listened: true, listeningAt: 0, openedAt: 0, now: 1_000 }).verdict,
    'wait',
  );
  assert.equal(
    renderVerdict({ listened: true, listeningAt: 0, openedAt: 0, now: RENDER_GRACE_MS }).verdict,
    'fail',
  );
});

test('the cap covers a service that answers and a renderer that never presents', () => {
  const verdict = renderVerdict({
    listened: true,
    listeningAt: 1_000,
    openedAt: 0,
    now: RENDER_CAP_MS + 5_000,
  });
  assert.equal(verdict.verdict, 'fail');
  assert.equal(verdict.listened, true);
});

test('the two failures say different things, because only one of them is Try again', () => {
  const never = renderFailureMessage({ listened: false, waitedMs: 600_000 });
  const late = renderFailureMessage({ listened: true, waitedMs: 56_000 });
  assert.match(never, /background service is still starting|has not answered/);
  assert.match(never, /quit Mute and open it again/i);
  assert.match(late, /did not finish loading/);
  assert.match(late, /quit Mute and open it again/i);
  assert.notEqual(never, late);
  assert.ok(!/could not open/i.test(never), 'the old sentence named nothing and is gone');
  assert.ok(!/could not open/i.test(late), 'the old sentence named nothing and is gone');
});

test('a service that answers late still gets its whole grace period', () => {
  // The cap is measured from the window opening and the grace from the service answering. Checking
  // the cap first gave a machine whose service answered at 9m59s one second of grace and failed it.
  const openedAt = 0;
  const listeningAt = 599_000;
  assert.equal(
    renderVerdict({ listened: true, listeningAt, openedAt, now: 600_000 }).verdict,
    'wait',
  );
  const late = renderVerdict({
    listened: true,
    listeningAt,
    openedAt,
    now: listeningAt + RENDER_GRACE_MS,
  });
  assert.equal(late.verdict, 'fail');
  assert.equal(late.sinceListeningMs, RENDER_GRACE_MS);
});

test('each failure states the interval it is about', () => {
  // "630 seconds after the background service answered" for a service that answered 31 seconds
  // earlier: the sentence reported the wait since the window opened under the other interval's name.
  const message = renderFailureMessage({
    listened: true,
    waitedMs: 630_000,
    sinceListeningMs: 31_000,
  });
  assert.match(message, /31 seconds after the background service answered/);
  assert.doesNotMatch(message, /630 seconds after the background service answered/);
});

test('the startup record carries one full stop, not two', () => {
  const message = renderFailureMessage({
    listened: true,
    waitedMs: 31_000,
    sinceListeningMs: 31_000,
  });
  assert.ok(message.endsWith('.'), 'the message is a sentence');
  const line = startupRecordLine(message);
  assert.ok(!line.includes('..'), `the record repeats the stop: ${line}`);
  assert.ok(line.endsWith('.'), 'the record ends in a sentence');
  assert.equal(startupRecordLine('the window closed before it presented').endsWith('..'), false);
});

test('a question or an exclamation is an ending too', () => {
  assert.ok(!startupRecordLine('did the window open?').includes('?.'));
  assert.ok(!startupRecordLine('the window never opened!').includes('!.'));
});
