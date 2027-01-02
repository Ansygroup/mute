/* The voice bar's words, kept out of the component so they can be read without a
   browser and tested without a microphone.

   The bar has one job beyond recording: it must not invite a hold that cannot
   send anything. A build whose /api/transcription/status says transcription is
   off has no way to hear, so the circle says that in one line and stops asking to
   be held. A status read that did not arrive is a different thing from a build
   that cannot hear, and it says so in its own words, because reporting a failed
   read as a fact about the build is how a working build gets called deaf. The
   states here are the whole truth the bar can tell. */

export type VoiceTone = 'hint' | 'quiet' | 'error';

export type VoiceInput = {
  /** There is a conversation to send to. On an address with no thread there is not. */
  thread: boolean;
  /** The status read has come back, whichever way it came back. */
  checked: boolean;
  /** The build can hear: transcription is configured. */
  available: boolean;
  /** The status read failed, so this build's hearing is unknown rather than off. */
  statusFailed?: boolean;
  /** The recogniser is being fetched, how far along it is, how long that number has stood still,
   * and whether it has outlasted the time a download should take. */
  preparing?: { progress?: number; stalledMs?: number; overdue?: boolean };
  /**
   * A download that had a percentage and is not running any more.
   *
   * Not the same as `preparing`, which means it still is. The bar had a line for a download in
   * flight and none for one that died, so a cut connection dropped it back to "Hold to talk" -
   * a resting line saying nothing had happened, at the moment the one thing that had happened was
   * that the download stopped.
   */
  stopped?: { progress?: number };
  /** A recording is open right now. */
  recording: boolean;
  /** A message is on its way to the thread. */
  sending: boolean;
  /** A turn is being worked on right now, so a hold is a stop and not a recording. */
  working: boolean;
  /**
   * The frame's last read did not come back, so it cannot tell whether a turn is being worked on.
   * This is not the same as a turn running, and it is not the same as none: the bar says what it
   * knows, which is that it does not know yet.
   */
  unknown?: boolean;
  /** What went wrong, from the microphone, the session or the send. */
  error?: string;
  /** Text already heard and not yet sent, kept after a failed send. */
  text: string;
};

export const voiceOffLine =
  'This build cannot hear: no transcription is configured, so the circle has nothing to send.';
export const voiceCheckingLine = 'Checking whether this build can hear.';
export const voiceUnreachableLine =
  'Mute did not answer, so the circle cannot tell whether this build can hear. It asks again when you come back to this window.';
export const voiceNoThreadLine = 'Nothing to talk to at this address.';
export const voiceUnsentLine = 'It did not send. Hold the circle to say it again.';
export const voiceWorkingLine = 'Working. Hold the circle to stop it.';
export const voiceUnknownTurnLine =
  'Mute did not answer, so the circle cannot tell whether it is working. It asks again when the connection comes back.';
export const voicePrepareFailedLine =
  'The voice could not be got ready on this machine. The circle stays off until it can.';

/** The one line for a first-use download: what is happening, and that it happens once. */
export function voicePreparingLine(progress: number): string {
  const percent = Number.isFinite(progress)
    ? ` (${Math.max(0, Math.min(100, Math.round(progress)))}%)`
    : '';
  return `Getting the voice ready${percent}. This happens once, and the words you say before it is ready cannot be heard.`;
}

/**
 * The same download when the engine has not said how far along it is. It says that, because a
 * line that looks identical with and without a number is how a stopped prepare passed for a busy
 * one: the sentence promised progress the bar could not see.
 */
export const voicePreparingUnreportedLine =
  'Getting the voice ready. This happens once, and the words you say before it is ready cannot be heard. The download has not said how far along it is.';

/**
 * How many times the bar re-asks for the voice, and how long it waits between asks.
 *
 * A prepare that failed used to be reported as a started download and never retried, so a single
 * failed request at the moment the engine was still coming up left the model unfetched for the life
 * of the window. Growing delays, not every poll: a prepare that fails and is re-sent on every render
 * is a different bug from the one this fixes.
 */
export const voicePrepareAttempts = 3;
export const voicePrepareRetryMs = [2_000, 10_000, 30_000] as const;

/** The wait before the next ask, or null when the bar has asked as many times as it will. */
export function voicePrepareRetryDelay(attempt: number): number | null {
  if (!Number.isInteger(attempt) || attempt < 0) return voicePrepareRetryMs[0];
  return voicePrepareRetryMs[attempt] ?? null;
}

/**
 * What the bar needs from a prepare answer to decide whether a refusal is the answer yet.
 *
 * Deliberately not `HearPrepare`: this file has no import from the client, and the bar only reads
 * these fields.
 */
export type PrepareRefusal =
  | { state: 'started' }
  | { state: 'idle' }
  | {
      state: 'failed';
      status?: number;
      /** The reason, for a log or a test. `HearPrepare` carries it on every refusal. */
      message: string;
      /** What the engine said, when it said something a person can act on. */
      said?: string;
    };

/**
 * The sentence to show for a refused prepare, or null when the refusal is not the answer yet.
 *
 * The route refuses with a 403 when voice input is off - `saved.voiceInputEnabled` is false, which
 * is its default and which only the page may set. The frame asks for the recogniser at the instant
 * the setup page is turning voice input on, so the first ask is refused in 3 ms against a
 * preference that had not been written yet, and the retry a second later is answered 200. The bar
 * used to show the refusal's own sentence - "Voice input is off. Turn it on in Settings, Voice and
 * audio, then try again." - to a person who had just turned it on, while the retry was already
 * pending. A refusal that will be asked again is not the answer.
 *
 * A 500 is shown at once: it is not a preference that might still land.
 */
export function voicePrepareShowsRefusal({
  attempt,
  answer,
}: {
  attempt: number;
  answer: PrepareRefusal;
}): string | null {
  if (answer.state !== 'failed') return null;
  const text = answer.said ?? voicePrepareFailedLine;
  if (answer.status === 403 && voicePrepareRetryDelay(attempt) !== null) return null;
  return text;
}

/** How long one percentage may stand still before the bar says the download stopped. */
export const voicePrepareStalledMs = 10_000;

/**
 * The download that has outlasted the time one should take, while the engine still reports no
 * number to read. This is the ceiling's sentence and it answers a different question from the
 * stall line: that one says "this has stopped", this one says "this is slow and still running".
 * It is only reachable when there is no number, because a download that is reporting progress is
 * already saying something truer and louder than this line could.
 */
export const voicePrepareOverdueLine =
  'Getting the voice ready. This is taking longer than it should, and it is still going.';

/**
 * The download that was running and is not any more: where it got to, and that it stopped.
 *
 * The last percentage the bar saw is the only fact it has about how far the download came, so it
 * says that number rather than a vaguer sentence. Whether it failed or was abandoned is not
 * something the bar can tell apart, and it does not guess: it says the download stopped.
 */
export function voicePrepareStoppedLine(progress?: number): string {
  const percent =
    typeof progress === 'number' && Number.isFinite(progress)
      ? ` at ${Math.max(0, Math.min(100, Math.round(progress)))}%`
      : '';
  return `The voice download stopped${percent} and did not finish. Nothing can be heard until it does.`;
}

/** The download that stopped advancing: the last number, and that it stopped. */
export function voicePrepareStalledLine(progress?: number): string {
  const percent =
    typeof progress === 'number' && Number.isFinite(progress)
      ? ` at ${Math.max(0, Math.min(100, Math.round(progress)))}%`
      : '';
  return `The voice download stopped${percent} and has not moved for ${Math.round(
    voicePrepareStalledMs / 1000,
  )} seconds. Nothing can be heard until it finishes.`;
}

/** Transcript lines join into one message; a later line never replaces an earlier one. */
export function joinHeard(current: string, heard: string): string {
  const line = heard.trim();
  if (!line) return current;
  const base = current.trimEnd();
  return base ? `${base} ${line}` : line;
}

/** What a hold on the circle would do right now. */
export type VoiceHold = 'stop' | 'hear' | 'none';

/**
 * A hold is a stop while a turn is being worked on, and a recording otherwise.
 *
 * Stopping needs no microphone, so it is offered on a build that cannot hear: the one
 * thing a person reaches for when Mute is doing the wrong thing must not depend on
 * whether this build can listen. While the recogniser is still being fetched a hold is
 * nothing, because a recording that cannot be read is worse than a circle that says why.
 */
export function voiceHold(input: {
  thread: boolean;
  checked: boolean;
  available: boolean;
  statusFailed?: boolean;
  preparing?: { progress?: number; stalledMs?: number; overdue?: boolean };
  stopped?: { progress?: number };
  sending: boolean;
  working: boolean;
  unknown?: boolean;
}): VoiceHold {
  if (!input.thread) return 'none';
  // A turn nobody can see is not a turn to stop, and a circle that cannot reach the server has
  // nothing to send. Both are said in the line under the circle instead of being acted on.
  if (input.unknown) return 'none';
  if (input.working) return 'stop';
  if (input.preparing || input.stopped) return 'none';
  if (input.checked && input.available && !input.sending) return 'hear';
  return 'none';
}

/** Whether holding the circle can lead anywhere. */
export function voiceCanHold(input: {
  thread: boolean;
  checked: boolean;
  available: boolean;
  statusFailed?: boolean;
  preparing?: { progress?: number; stalledMs?: number; overdue?: boolean };
  stopped?: { progress?: number };
  sending: boolean;
  working: boolean;
  unknown?: boolean;
}) {
  return voiceHold(input) !== 'none';
}

/** Whether a release has something to send. Whitespace is not a message. */
export function voiceSends(text: string): boolean {
  return text.trim().length > 0;
}

/** The one line under the circle. */
export function voiceHint(input: VoiceInput): { text: string; tone: VoiceTone } {
  if (input.error) return { text: input.error, tone: 'error' };
  if (input.sending) return { text: 'Sending', tone: 'hint' };
  if (input.unknown) return { text: voiceUnknownTurnLine, tone: 'quiet' };
  if (input.working) return { text: voiceWorkingLine, tone: 'hint' };
  if (!input.thread) return { text: voiceNoThreadLine, tone: 'quiet' };
  if (!input.checked) return { text: voiceCheckingLine, tone: 'quiet' };
  if (input.statusFailed) return { text: voiceUnreachableLine, tone: 'quiet' };
  if (!input.available) return { text: voiceOffLine, tone: 'quiet' };
  if (input.preparing) {
    const { progress, stalledMs } = input.preparing;
    // A download that has stopped advancing is not a wait, and saying so is the whole point of
    // this line: the bar may only claim work it can see happening. A number is what makes
    // "stopped advancing" a fact: with no percentage to read, nothing has been seen to stop, and
    // the honest line is that the engine has not reported one.
    if (
      typeof progress === 'number' &&
      typeof stalledMs === 'number' &&
      stalledMs >= voicePrepareStalledMs
    )
      return { text: voicePrepareStalledLine(progress), tone: 'error' };
    if (typeof progress === 'number') return { text: voicePreparingLine(progress), tone: 'hint' };
    // No number to read: past the ceiling the bar stops implying that a number is coming and says
    // the one thing it does know - this is slow, and it has not stopped.
    if (input.preparing.overdue) return { text: voicePrepareOverdueLine, tone: 'hint' };
    return { text: voicePreparingUnreportedLine, tone: 'hint' };
  }
  if (input.stopped)
    return { text: voicePrepareStoppedLine(input.stopped.progress), tone: 'error' };
  if (input.recording) return { text: 'Listening', tone: 'hint' };
  if (voiceSends(input.text)) return { text: voiceUnsentLine, tone: 'error' };
  return { text: 'Hold to talk', tone: 'hint' };
}
