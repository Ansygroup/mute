import rules from '../design/mascot-state.json';
import '../design/mascot-panel.css';

/*
 * The mascot over the transcript: the plush on its white disc, with the word under it.
 *
 * The face is the one render the app already ships, `/mute/plush.png`, and it is the same picture in
 * every state. A plush that redraws itself per state would be new art of his character, and the
 * character is his; the state is carried by the word, the dot and the motion - the disc bobs, and
 * the dot pulses while the face is busy. Where 96dp cannot hold the plush, a header or a signal
 * disc, the small mark is `/mute/mark.svg`: the silhouette of the same character.
 *
 * It is the product's face rather than a status card: no glass, no accent, no control, and no colour
 * carrying a meaning. It takes no fixed position, so it belongs to the column it sits in and can
 * never cover the composer.
 */

export type MascotState = 'idle' | 'listening' | 'speaking' | 'working' | 'waiting';

/*
 * The words and the precedence are not written here: they are `src/web/design/mascot-state.json`, the one
 * vocabulary both apps read, so the phone and the computer cannot answer "which state wins" or "what
 * does it say" differently. This file decides how the face looks, not what the states are called.
 */
const WORDS = rules.words as Record<MascotState, string>;
const ORDER = rules.precedence as MascotState[];

/** The one face. Not per state: the state is the word, the dot and the motion. */
export const MASCOT_FACE = `/mute/${rules.assets.face}`;

/** The mark for the places where the plush would be illegible. */
export const MASCOT_MARK = `/mute/${rules.assets.mark}`;

/*
 * The state, from what the turn is doing. One place decides the order, so the page does not have to:
 * a person talking beats the model speaking, which beats working, which beats waiting, and nothing
 * at all is idle. Written as a function rather than left to each caller so two screens cannot
 * disagree about which state wins.
 */
export function mascotStateFrom(turn: {
  listening?: boolean;
  speaking?: boolean;
  working?: boolean;
  waiting?: boolean;
}): MascotState {
  for (const state of ORDER) if (turn[state as keyof typeof turn]) return state;
  return 'idle';
}

export function MascotPanel({
  state = 'idle',
  word,
  className,
}: {
  state?: MascotState;
  /** Override the word; by default it is the state's own. */
  word?: string;
  className?: string;
}) {
  const settled: MascotState = ORDER.includes(state) ? state : 'idle';
  return (
    <div className={className ? `mascot-panel ${className}` : 'mascot-panel'} data-state={settled}>
      <span className="mascot-panel-face">
        <img src={MASCOT_FACE} alt="" draggable={false} width={96} height={96} />
        <span className="mascot-panel-dot" aria-hidden="true" />
      </span>
      <span className="mascot-panel-word" role="status">
        {word ?? WORDS[settled]}
      </span>
    </div>
  );
}
