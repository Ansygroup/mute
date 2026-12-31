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
 * Whether Mute can answer, which is a different question from whether a model is ready.
 *
 * The server reports `llmReady` for a local road that has not given up - `turnCanStart` counts
 * `not-installed` as carrying - so a keyless machine with nothing installed says it is ready and
 * then cannot answer a word. A provider of the owner's own, or a local model that has actually
 * reached `ready`, are the only two states that can answer. An absent `providerConfigured` is not
 * read as "no provider": a state that does not say so keeps the answer it had, so the only machines
 * that change are the ones the server has told us about.
 */
export function answerableFrom(input: {
  providerConfigured?: boolean;
  localModelPhase?: string;
}): boolean {
  return input.providerConfigured !== false || input.localModelPhase === 'ready';
}

/**
 * The one voice control has two jobs, and which one it does depends on whether Mute can answer.
 * With a model, the button records a voice message. With none, dictation is the only way to
 * speak at all, so the same button dictates into the draft. One control, one colour, and the
 * case where the owner has no key still works.
 *
 * The input is named `canAnswer` and not `modelReady` because the name is what went wrong: the
 * composer was handed `llmReady`, a flag that says a model is ready when nothing is installed, and
 * the installed Windows run 52843757049 drew the recorder for a person with no key to record for.
 * The dictate control the walk waits for was then absent for as long as the run cared to wait.
 */
export function voiceButtonMode(input: { canAnswer: boolean }): 'record' | 'dictate' {
  return input.canAnswer ? 'record' : 'dictate';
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
}): boolean {
  return input.mode === 'dictate' && input.localInput?.state === 'not_downloaded';
}

/**
 * Whether a build has no way to hear at all, which is the one case where the composer opens by
 * itself.
 *
 * The status answer carries two things: whether a hold would do anything (`enabled`), and why
 * (`voice`). Since voice input became a consent gate those are no longer the same question, and a
 * build whose voice input is off is not deaf - it is doing what the owner asked, and a fresh
 * install is exactly that. Only a build with nothing to hear with opens the bar for someone who
 * would otherwise be pressing a dead circle. An answer without `voice` is an older server, where
 * `enabled: false` still means precisely "cannot hear", and it keeps the old behaviour.
 */
export function voiceCannotHear(
  status: { enabled?: boolean; voice?: string } | null | undefined,
): boolean {
  if (status?.enabled !== false) return false;
  return status.voice === undefined || status.voice === 'unavailable';
}
