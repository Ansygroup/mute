/*
 * Whether any voice clip is being played right now.
 *
 * The player lives inside each message, so nothing above it knows that a voice is speaking. This is
 * the smallest thing that answers the question the mascot asks: a count of the players that are
 * playing, and a way to be told when it changes. It is not a store of media state - the players own
 * that - only the fact that one of them is talking.
 */

type Listener = (speaking: boolean) => void;

const playing = new Set<string>();
const listeners = new Set<Listener>();

function announce() {
  const speaking = playing.size > 0;
  for (const listener of listeners) listener(speaking);
}

export function setClipPlaying(id: string, isPlaying: boolean) {
  const had = playing.has(id);
  if (isPlaying === had) return;
  if (isPlaying) playing.add(id);
  else playing.delete(id);
  announce();
}

export function isSpeaking() {
  return playing.size > 0;
}

export function onSpeakingChange(listener: Listener) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
