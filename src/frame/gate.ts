/* The voice gate: when a microphone that is always on decides a turn has started, and when
   it decides the turn is over.

   It is a pure clock, fed one frame at a time with whether that frame held speech and how
   long the frame was, so the rules can be read and tested without a microphone, a model or
   a browser. The detector itself (Silero VAD) decides `speech`; nothing here knows what a
   voice is.

   The rules, in the order they matter:

   - A turn opens after `startSpeechMs` of continuous speech. A single frame of noise cannot
     open one, and a cough that never reaches the threshold is not a turn.
   - A turn closes after `endSilenceMs` of continuous silence. Silence shorter than that is a
     pause, not an ending, so "no, no, wait" with breaths between the words is one turn.
   - While a reply is playing, the gate still opens on speech, but it says `bargeIn` only
     after `bargeInMs` of it: a cough or a door must not cut a sentence in half, and the
     person who wants to interrupt has to say something worth interrupting with. */

export type GateConfig = {
  /** Continuous speech that opens a turn, in milliseconds. */
  startSpeechMs: number;
  /** Continuous silence that closes it, in milliseconds. */
  endSilenceMs: number;
  /** Speech that cuts a reply that is playing, in milliseconds. */
  bargeInMs: number;
};

export const gateDefaults: GateConfig = {
  startSpeechMs: 96,
  endSilenceMs: 400,
  bargeInMs: 300,
};

export type GateState = {
  /** A turn is open: the microphone is being listened to on purpose. */
  open: boolean;
  /** Continuous speech seen while closed, or continuous silence seen while open. */
  run: number;
};

export const gateClosed: GateState = { open: false, run: 0 };

export type GateEvent = 'open' | 'close' | 'bargeIn';

export type GateStep = { state: GateState; event: GateEvent | null };

/** One frame of the clock. `ms` is that frame's length; `speech` is the detector's answer. */
export function gateStep(
  state: GateState,
  frame: { speech: boolean; ms: number },
  config: GateConfig = gateDefaults,
  options: { replyPlaying?: boolean } = {},
): GateStep {
  const ms = Math.max(0, frame.ms);
  if (!state.open) {
    if (!frame.speech) return { state: { open: false, run: 0 }, event: null };
    const run = state.run + ms;
    // While a reply plays, the same speech that would open a turn is the speech that cuts it,
    // so the reply stops on the first word rather than on the first sound - and a cough that
    // never becomes a word does not open a turn at all.
    if (options.replyPlaying) {
      if (run >= config.bargeInMs) return { state: { open: true, run: 0 }, event: 'bargeIn' };
      return { state: { open: false, run }, event: null };
    }
    if (run >= config.startSpeechMs) return { state: { open: true, run: 0 }, event: 'open' };
    return { state: { open: false, run }, event: null };
  }
  if (frame.speech) return { state: { open: true, run: 0 }, event: null };
  const run = state.run + ms;
  if (run >= config.endSilenceMs) return { state: gateClosed, event: 'close' };
  return { state: { open: true, run }, event: null };
}

/**
 * The gate fed a whole timeline, which is what a test and a measurement both want: one call
 * in, the events out with the time they happened.
 */
export function gateRun(
  timeline: readonly { speech: boolean; ms: number }[],
  config: GateConfig = gateDefaults,
  options: { replyPlayingUntilMs?: number } = {},
): { at: number; event: GateEvent }[] {
  const events: { at: number; event: GateEvent }[] = [];
  let state = gateClosed;
  let at = 0;
  for (const frame of timeline) {
    const playing = options.replyPlayingUntilMs !== undefined && at < options.replyPlayingUntilMs;
    const step = gateStep(state, frame, config, { replyPlaying: playing });
    state = step.state;
    at += frame.ms;
    if (step.event) events.push({ at, event: step.event });
  }
  return events;
}
