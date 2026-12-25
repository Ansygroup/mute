export interface PushToTalkWindow {
  startMs: number;
  endMs: number;
}

/** The slice of the recording one chunk covers. Windows follow the server's own window length. */
export function pushToTalkWindow(
  recordingMs: number,
  windowMs: number,
  sent: number,
): PushToTalkWindow {
  const startMs = Math.max(0, sent) * windowMs;
  const endMs = Math.min(Math.max(recordingMs, 0), startMs + windowMs);
  return { startMs, endMs };
}

/** Transcript text joins the draft; it never replaces what the owner already wrote. */
export function appendTranscript(current: string, heard: string): string {
  const text = heard.trim();
  if (!text) return current;
  const base = current.trimEnd();
  return base ? `${base} ${text}` : text;
}

export const pushToTalkBlocked =
  'Microphone access is blocked, so push to talk cannot record. Allow the microphone for this site in your browser settings, then press it again.';

export const pushToTalkUnavailable =
  'Push to talk needs a microphone this browser can open. Check that one is connected, then press it again.';

export const pushToTalkFailed = 'Push to talk stopped: the recording could not be sent.';

/**
 * A microphone another app holds is not a failed send: nothing was recorded and nothing was sent.
 * The browser does not say which app, and guessing one would be worse than saying what is known.
 */
/**
 * A disabled control that explains nothing is the app knowing something and not saying it. This is
 * what the dictate button says when the server has no on-device engine to transcribe with: not a
 * permission problem, not a model the person has to fetch, and nothing they did.
 */
export const dictationUnavailable =
  "Dictation is unavailable on this machine: Mute's on-device speech engine cannot run here. Type your message instead.";

export const pushToTalkBusy =
  'The microphone could not be opened: another app may be using it. Close the app that is recording, then press again.';

/** Why a microphone attempt failed, as the owner should read it. */
export function pushToTalkError(error: unknown): string {
  const name = (error as { name?: string } | undefined)?.name;
  if (name === 'NotAllowedError' || name === 'SecurityError') return pushToTalkBlocked;
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return pushToTalkUnavailable;
  // NotReadableError is what Chromium raises when the device cannot be started, which is what an
  // Exclusive-use app produces; TrackStartError is the older name for the same thing.
  if (name === 'NotReadableError' || name === 'TrackStartError') return pushToTalkBusy;
  return pushToTalkFailed;
}

/**
 * The one voice control has two jobs, and which one it does depends on whether Mute can answer.
 * With a model, the button records a voice message. With none, dictation is the only way to
 * speak at all, so the same button dictates into the draft. One control, one colour, and the
 * case where the owner has no key still works.
 */
export function voiceButtonMode(input: { modelReady: boolean }): 'record' | 'dictate' {
  return input.modelReady ? 'record' : 'dictate';
}

/**
 * On a machine with no key, the on-device engine is the only thing that can transcribe, and its
 * model is not in the package: the first press would put a 160 MB download inside the person's
 * first sentence, with nothing on screen to say so. The page asks for the model as soon as it
 * knows dictation is the path, once, and the progress it already polls becomes visible.
 */
export function shouldPrepareOnDeviceInput(input: {
  mode: 'record' | 'dictate';
  localInput?: { state: string } | undefined;
  /** Absent on an older server that has no switch; only an explicit off stops the fetch. */
  voiceInputEnabled?: boolean | undefined;
}): boolean {
  // Voice input off is the owner's answer: nothing is fetched for a microphone
  // he has not turned on, so the refusal never has to be explained as a failure.
  if (input.voiceInputEnabled === false) return false;
  return input.mode === 'dictate' && input.localInput?.state === 'not_downloaded';
}
