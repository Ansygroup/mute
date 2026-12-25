import assert from 'node:assert/strict';
import test from 'node:test';

/*
 * Imported through a variable so the typecheck does not demand a declaration file for a plain .mjs
 * module the desktop shell loads directly. The shape the cases below use is declared here, which is
 * also the shape main.mjs relies on: a verdict and a sentence.
 */
const renderDeadlinePath = '../desktop/main/render-deadline.mjs';
const { RENDER_CAP_MS, RENDER_GRACE_MS, renderFailureMessage, renderVerdict } = (await import(
  renderDeadlinePath
)) as {
  RENDER_CAP_MS: number;
  RENDER_GRACE_MS: number;
  renderFailureMessage: (input: { listened: boolean; waitedMs: number }) => string;
  renderVerdict: (input: {
    listened: boolean;
    listeningAt?: number;
    openedAt: number;
    now: number;
    graceMs?: number;
    capMs?: number;
  }) => {
    verdict: 'wait' | 'fail';
    listened: boolean;
    waitedMs: number;
    sinceListeningMs?: number;
  };
};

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
