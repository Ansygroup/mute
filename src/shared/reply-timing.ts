// The two moments a reply spends its time between: the first token the model sends, and the first
// Text the person actually sees. The gap between them is buffering on this side, not the model, so
// It is the number to look at when a reply feels slow even though the provider streams.

export type ReplyTiming = {
  // When the model stream opened, from the same clock as the two marks below.
  startedAt: number;
  // When the first text delta arrived, or 0 while none has.
  firstDeltaAt: number;
  // When buffered text first left for the person, or 0 while none has.
  firstSendAt: number;
  // Characters in that first text.
  firstSendChars: number;
};

export const replyTiming = (startedAt: number): ReplyTiming => ({
  startedAt,
  firstDeltaAt: 0,
  firstSendAt: 0,
  firstSendChars: 0,
});

// A new model message re-anchors the clock, but only until text arrives: after that the first delta
// Is the number the person waits for and it must not move.
export function anchorReply(timing: ReplyTiming, at: number): void {
  if (!timing.firstDeltaAt) timing.startedAt = at;
}

export function noteDelta(timing: ReplyTiming, at: number): void {
  if (!timing.firstDeltaAt) timing.firstDeltaAt = at;
}

export function noteSend(timing: ReplyTiming, at: number, chars: number): void {
  if (timing.firstSendAt) return;
  timing.firstSendAt = at;
  timing.firstSendChars = chars;
}

// The measurement line, or undefined when no text delta ever arrived: a turn that only called tools
// Has nothing to report about buffering.
export function replyTimingLine(turnId: string, timing: ReplyTiming): string | undefined {
  if (!timing.firstDeltaAt) return undefined;
  const firstDelta = Math.round(timing.firstDeltaAt - timing.startedAt);
  if (!timing.firstSendAt)
    return `[reply] turn=${turnId} first_delta=${firstDelta}ms first_send=none`;
  const firstSend = Math.round(timing.firstSendAt - timing.startedAt);
  return `[reply] turn=${turnId} first_delta=${firstDelta}ms first_send=${firstSend}ms first_send_chars=${timing.firstSendChars} held=${firstSend - firstDelta}ms`;
}
