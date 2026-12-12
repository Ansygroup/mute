import assert from 'node:assert/strict';
import test from 'node:test';
import {
  anchorReply,
  noteDelta,
  noteSend,
  replyTiming,
  replyTimingLine,
} from '../src/shared/reply-timing.ts';

test('a turn that only called tools reports nothing', () => {
  const timing = replyTiming(1_000);
  noteSend(timing, 1_400, 20);
  assert.equal(replyTimingLine('turn-1', timing), undefined);
});

test('the line carries the wait before the first token and the wait before the first text', () => {
  const timing = replyTiming(1_000);
  noteDelta(timing, 1_500);
  noteSend(timing, 43_800, 61);
  assert.equal(
    replyTimingLine('turn-1', timing),
    '[reply] turn=turn-1 first_delta=500ms first_send=42800ms first_send_chars=61 held=42300ms',
  );
});

test('text that arrived but was never sent says so instead of showing a send time', () => {
  const timing = replyTiming(2_000);
  noteDelta(timing, 2_250);
  assert.equal(
    replyTimingLine('turn-2', timing),
    '[reply] turn=turn-2 first_delta=250ms first_send=none',
  );
});

test('the first mark wins, so later deltas and sends do not move it', () => {
  const timing = replyTiming(1_000);
  noteDelta(timing, 1_100);
  noteDelta(timing, 1_900);
  noteSend(timing, 2_000, 12);
  noteSend(timing, 5_000, 400);
  assert.equal(
    replyTimingLine('turn-3', timing),
    '[reply] turn=turn-3 first_delta=100ms first_send=1000ms first_send_chars=12 held=900ms',
  );
});

test('a new model message re-anchors the clock only before text arrives', () => {
  const before = replyTiming(1_000);
  anchorReply(before, 3_000);
  noteDelta(before, 3_200);
  assert.equal(
    replyTimingLine('turn-4', before),
    '[reply] turn=turn-4 first_delta=200ms first_send=none',
  );

  const after = replyTiming(1_000);
  noteDelta(after, 1_500);
  anchorReply(after, 9_000);
  noteSend(after, 9_500, 30);
  assert.equal(
    replyTimingLine('turn-5', after),
    '[reply] turn=turn-5 first_delta=500ms first_send=8500ms first_send_chars=30 held=8000ms',
  );
});
