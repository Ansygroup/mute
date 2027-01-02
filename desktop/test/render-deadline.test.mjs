import assert from 'node:assert/strict';
import test from 'node:test';
import {
  chatFailureRecord,
  loadStateLine,
  RENDER_SILENCE_MS,
  RENDER_TICK_MS,
  RENDER_TICK_TOLERANCE_MS,
  rearmAfterBlock,
  renderVerdict,
  tickCanJudge,
} from '../main/render-deadline.mjs';

test('a tick that arrives on time can judge the window, and one that arrives after a block cannot', () => {
  const dueAt = 10_000;
  assert.equal(tickCanJudge({ now: dueAt, dueAt }), true);
  assert.equal(tickCanJudge({ now: dueAt + RENDER_TICK_MS, dueAt }), true);
  assert.equal(tickCanJudge({ now: dueAt + RENDER_TICK_TOLERANCE_MS, dueAt }), true);
  assert.equal(tickCanJudge({ now: dueAt + RENDER_TICK_TOLERANCE_MS + 1, dueAt }), false);
  // The 49.9 s block run #201 recorded, as the tick that carried its verdict.
  assert.equal(tickCanJudge({ now: dueAt + 49_900, dueAt }), false);
});

test('re-arming moves both clocks by the block, so the wait is measured again from when the loop returned', () => {
  const rearmed = rearmAfterBlock({ openedAt: 0, listeningAt: 1_000, blockedMs: 49_900 });
  assert.deepEqual(rearmed, { openedAt: 49_900, listeningAt: 50_900 });
  assert.deepEqual(rearmAfterBlock({ openedAt: 0, listeningAt: undefined, blockedMs: 5_000 }), {
    openedAt: 5_000,
    listeningAt: undefined,
  });
});

test('a block inside the grace does not fail a window the blocked loop could not have seen present', () => {
  // The shape of issue 1608: the window opens, the service answers a second later, and 8 s into the
  // 30 s grace the main process blocks for 49.9 s. The verdict used to be stamped on the first tick
  // after the block, 57 s after the service answered, which failed a window nothing had watched.
  const openedAt = 0;
  const listeningAt = 1_000;
  const dueAt = openedAt + RENDER_TICK_MS;
  const blockStart = 8_000;
  const blockedMs = 49_900;
  const now = blockStart + blockedMs;

  assert.equal(tickCanJudge({ now, dueAt: blockStart }), false);
  const rearmed = rearmAfterBlock({ openedAt, listeningAt, blockedMs: now - blockStart });
  assert.equal(
    renderVerdict({ listened: true, ...rearmed, now }).verdict,
    'wait',
    'the tick after a block must not be the tick that fails the window',
  );
  // The deadline is not removed by re-arming: a window that still has not presented by the end of the
  // grace, measured from when the loop came back, fails on a tick that can judge it. The grace is
  // `RENDER_SILENCE_MS`, not the 30 s this test was written against - the 30 s came from the flat
  // deadline the silence rule replaced, and asserting it here failed against the rule it now reads.
  const late = rearmed.listeningAt + RENDER_SILENCE_MS;
  assert.equal(renderVerdict({ listened: true, ...rearmed, now: late }).verdict, 'fail');
});

test('the failure record says where the page had got to, which silence never records itself', () => {
  // Run 53258707546: the chat window was created at 06:35:59.743 and the log held nothing about it
  // until the deadline failed it 135 seconds later. Neither `did-finish-load` nor `did-fail-load`
  // fires for a navigation that stops, so without this line a run cannot tell a page waiting on the
  // engine from a renderer that never existed.
  assert.equal(
    loadStateLine({ loading: true, url: 'http://127.0.0.1:4123/', pid: 8124 }),
    'It was still loading http://127.0.0.1:4123/ (renderer process 8124).',
  );
  assert.equal(
    loadStateLine({ loading: false, url: 'http://127.0.0.1:4123/', pid: 8124 }),
    'It had stopped loading http://127.0.0.1:4123/ (renderer process 8124).',
  );
  assert.equal(
    loadStateLine({ loading: true, url: '', pid: 0 }),
    'It had no renderer process, and its last address was no address.',
  );
  // A destroyed window throws on every one of the three reads; the record still has to be written.
  assert.equal(
    loadStateLine({ loading: undefined, url: '', pid: 0 }),
    'It had no renderer process, and its last address was no address.',
  );
  // The reason may already end in a stop; the record must not read "window..".
  assert.equal(
    chatFailureRecord("Mute's window did not finish loading: nothing asked in 126 seconds.", {
      loading: true,
      url: 'http://127.0.0.1:4123/',
      pid: 8124,
    }),
    "Chat window did not open: Mute's window did not finish loading: nothing asked in 126 seconds. It was still loading http://127.0.0.1:4123/ (renderer process 8124).",
  );
});
