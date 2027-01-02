import { useSyncExternalStore } from 'react';

/**
 * What the microphone and the speaker are doing, in one place.
 *
 * The face over the transcript has to know when it is hearing the person and when it is speaking,
 * and both of those live inside components far below the page: the recorder and the dictation hook
 * are the composer's, and playback is the audio player's. Threading a prop down from the page would
 * put the panel's state in every component between them, so the two things that know announce it
 * here and the page subscribes once.
 *
 * A source is named, not counted: two players open at once cannot leave the face saying "Speaking"
 * after the second one stops, and a component that unmounts mid-playback takes its own claim with it
 * through `clear`.
 */

export type VoiceKind = 'listening' | 'speaking';

export interface VoiceActivity {
  listening: boolean;
  speaking: boolean;
}

const sources: Record<VoiceKind, Set<string>> = { listening: new Set(), speaking: new Set() };
const listeners = new Set<() => void>();
let snapshot: VoiceActivity = { listening: false, speaking: false };

function publish() {
  const next = { listening: sources.listening.size > 0, speaking: sources.speaking.size > 0 };
  if (next.listening === snapshot.listening && next.speaking === snapshot.speaking) return;
  snapshot = next;
  for (const listener of listeners) listener();
}

/** Claim or release the claim that this source is doing `kind`. */
export function setVoiceSource(kind: VoiceKind, source: string, on: boolean) {
  const set = sources[kind];
  const had = set.has(source);
  if (on === had) return;
  if (on) set.add(source);
  else set.delete(source);
  publish();
}

/** Drop every claim a source made, for a component that unmounts mid-recording or mid-playback. */
export function clearVoiceSource(source: string) {
  let changed = false;
  for (const kind of ['listening', 'speaking'] as const)
    if (sources[kind].delete(source)) changed = true;
  if (changed) publish();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function getSnapshot(): VoiceActivity {
  return snapshot;
}

/** The current activity, for code that is not a component (and for the tests). */
export function readVoiceActivity(): VoiceActivity {
  return snapshot;
}

/** The current activity, for a component that has to render it. */
export function useVoiceActivity(): VoiceActivity {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
