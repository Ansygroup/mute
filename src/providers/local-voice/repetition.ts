/*
 * A recognizer that loses the audio can settle into a loop and repeat one
 * phrase until it runs out of room: a real transcript from the Egyptian test
 * set came back as "من الهاتف" twenty times over seven seconds of speech.
 *
 * The guard is deliberately blunt and only touches the obvious case. A person
 * says "لا لا لا" and means it, so a short run of repeats is left alone; a run
 * this long is the recognizer, not the speaker.
 */
const MIN_REPEATS = 5;
const MAX_UNIT = 8;

function matchesAt(tokens: string[], at: number, unit: string[]): boolean {
  if (at + unit.length > tokens.length) return false;
  for (let index = 0; index < unit.length; index++)
    if (tokens[at + index] !== unit[index]) return false;
  return true;
}

/**
 * Collapse a phrase the recognizer repeated back to back until it ran out of
 * audio. Returns the text unchanged when nothing repeats that many times.
 */
export function collapseRepetition(text: string, minRepeats = MIN_REPEATS): string {
  const tokens = text.split(/\s+/).filter(Boolean);
  if (tokens.length < minRepeats) return text;

  const kept: string[] = [];
  let at = 0;
  while (at < tokens.length) {
    let collapsed = false;
    /*
     * Shortest unit first: a wider window can match a phrase that is itself
     * periodic, and collapsing that would leave the phrase several times over.
     */
    for (
      let width = 1;
      width <= Math.min(MAX_UNIT, Math.floor((tokens.length - at) / minRepeats));
      width++
    ) {
      const unit = tokens.slice(at, at + width);
      let repeats = 1;
      while (matchesAt(tokens, at + repeats * width, unit)) repeats++;
      if (repeats >= minRepeats) {
        kept.push(...unit);
        at += repeats * width;
        collapsed = true;
        break;
      }
    }
    if (!collapsed) {
      kept.push(tokens[at]);
      at++;
    }
  }
  return kept.join(' ');
}
