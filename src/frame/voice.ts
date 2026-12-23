/* The voice bar's words, kept out of the component so they can be read without a
   browser and tested without a microphone.

   The bar has one job beyond recording: it must not invite a hold that cannot
   send anything. A build whose /api/transcription/status says transcription is
   off has no way to hear, so the circle says that in one line and stops asking to
   be held. The states here are the whole truth the bar can tell. */

export type VoiceTone = 'hint' | 'quiet' | 'error';

export type VoiceInput = {
  /** The status read has come back, whichever way it came back. */
  checked: boolean;
  /** The build can hear: transcription is configured. */
  available: boolean;
  /** A recording is open right now. */
  recording: boolean;
  /** A message is on its way to the thread. */
  sending: boolean;
  /** What went wrong, from the microphone, the session or the send. */
  error?: string;
  /** Text already heard and not yet sent, kept after a failed send. */
  text: string;
};

export const voiceOffLine =
  'This build cannot hear: no transcription is configured, so the circle has nothing to send.';
export const voiceCheckingLine = 'Checking whether this build can hear.';
export const voiceUnsentLine = 'It did not send. Hold the circle to say it again.';

/** Transcript lines join into one message; a later line never replaces an earlier one. */
export function joinHeard(current: string, heard: string): string {
  const line = heard.trim();
  if (!line) return current;
  const base = current.trimEnd();
  return base ? `${base} ${line}` : line;
}

/** Whether holding the circle can lead anywhere. A build that cannot hear never invites a hold. */
export function voiceCanHold(input: Pick<VoiceInput, 'checked' | 'available' | 'sending'>) {
  return input.checked && input.available && !input.sending;
}

/** Whether a release has something to send. Whitespace is not a message. */
export function voiceSends(text: string): boolean {
  return text.trim().length > 0;
}

/** The one line under the circle. */
export function voiceHint(input: VoiceInput): { text: string; tone: VoiceTone } {
  if (input.error) return { text: input.error, tone: 'error' };
  if (!input.checked) return { text: voiceCheckingLine, tone: 'quiet' };
  if (!input.available) return { text: voiceOffLine, tone: 'quiet' };
  if (input.sending) return { text: 'Sending', tone: 'hint' };
  if (input.recording) return { text: 'Listening', tone: 'hint' };
  if (voiceSends(input.text)) return { text: voiceUnsentLine, tone: 'error' };
  return { text: 'Hold to talk', tone: 'hint' };
}
