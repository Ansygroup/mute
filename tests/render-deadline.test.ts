import assert from 'node:assert/strict';
import test from 'node:test';
import {
  RENDER_CAP_MS,
  RENDER_SILENCE_MS,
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

test('a window whose page is being served is not called late, however long the start takes', () => {
  // The run of 2027-01-01: created at 15:04:02.297 with the service answered at 15:04:00.799, so the
  // old grace had already started and expired 30 s later - while the thread that serves the page was
  // inside a 10.8 s native call. The page was not late; the app was not running.
  const openedAt = 0;
  // The service answered before the window existed.
  const listeningAt = -1_500;
  const verdict = renderVerdict({
    listened: true,
    listeningAt,
    openedAt,
    now: 30_000,
    servedAt: 28_000,
  });
  assert.equal(verdict.verdict, 'wait', 'a page that asked for something two seconds ago is alive');
  assert.equal(verdict.served, true);
});

test('the verdict comes after two minutes of silence, not after elapsed time', () => {
  const openedAt = 0;
  const listeningAt = 1_000;
  const quiet = renderVerdict({
    listened: true,
    listeningAt,
    openedAt,
    now: 600_000,
    servedAt: 600_000 - RENDER_SILENCE_MS + 1,
  });
  assert.equal(quiet.verdict, 'wait', 'one millisecond short of the budget is still a wait');
  const late = renderVerdict({
    listened: true,
    listeningAt,
    openedAt,
    now: 600_000,
    servedAt: 600_000 - RENDER_SILENCE_MS,
  });
  assert.equal(late.verdict, 'fail');
  assert.equal(late.silentMs, RENDER_SILENCE_MS);
  assert.equal(late.served, true);
});

test('a page that was never served fails, and says it was never served', () => {
  const late = renderVerdict({
    listened: true,
    listeningAt: 1_000,
    openedAt: 0,
    now: 1_000 + RENDER_SILENCE_MS,
  });
  assert.equal(late.verdict, 'fail');
  assert.equal(late.served, false);
  const message = renderFailureMessage(late);
  assert.match(message, /never asked the app for anything/);
  assert.match(message, /quit Mute and open it again/i);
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
  const stopped = renderFailureMessage({
    listened: true,
    waitedMs: 600_000,
    silentMs: 130_000,
    served: true,
    servedAgoMs: 130_000,
  });
  assert.match(never, /background service is still starting|has not answered/);
  assert.match(never, /quit Mute and open it again/i);
  assert.match(stopped, /stopped being served/);
  assert.match(stopped, /last answered it 130 seconds ago/);
  assert.match(stopped, /quit Mute and open it again/i);
  assert.notEqual(never, stopped);
});

test('each failure states the interval it is about', () => {
  // "630 seconds after the background service answered" for a service that answered 31 seconds
  // earlier: the sentence reported the wait since the window opened under the other interval's name.
  const message = renderFailureMessage({
    listened: true,
    waitedMs: 630_000,
    silentMs: 31_000,
    served: false,
  });
  assert.match(message, /in 31 seconds/);
  assert.doesNotMatch(message, /630 seconds/);
});

test('a silence is not printed as the wait since another window was answered', () => {
  /*
   * Run 53258707546: the chat window opened at 06:35:59 and was called failed after 135 seconds of
   * silence, but the last answer had gone to the setup window at 06:35:25, so the sentence said the
   * app last answered it 169 seconds ago. The verdict is about the 135 seconds.
   */
  const message = renderFailureMessage({
    listened: true,
    waitedMs: 135_000,
    silentMs: 135_000,
    served: true,
    servedAgoMs: 169_000,
  });
  assert.match(message, /in 135 seconds/);
  assert.doesNotMatch(message, /169 seconds/);
  assert.match(message, /quit Mute and open it again/i);
});

test('the startup record carries one full stop, not two', () => {
  const message = renderFailureMessage({
    listened: true,
    waitedMs: 31_000,
    silentMs: 31_000,
    served: false,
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
