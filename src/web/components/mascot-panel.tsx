import { useEffect, useState } from 'react';
import { prefersReducedMotion } from './motion';
import '../design/mascot-panel.css';

/*
 * The mascot over the transcript: the face that is always there, and the word under it.
 *
 * The face is the glyph set, one shape per state, because the state has to be visible in the face
 * and not only in the word. The plush render is the logo and stays one picture; it is not the face
 * that moves, and dropping the glyph for the plush would take the states away.
 *
 * It is the product's face rather than a status card: no glass, no accent, no control, and no
 * colour carrying a meaning - the state is in the word and in the shape. It takes no fixed
 * position, so it belongs to the column it sits in and can never cover the composer.
 */

export type MascotState = 'idle' | 'listening' | 'speaking' | 'working' | 'waiting';

const WORDS: Record<MascotState, string> = {
  idle: 'Here',
  listening: 'Listening',
  speaking: 'Speaking',
  working: 'Working',
  waiting: 'Waiting',
};

const STATES: MascotState[] = ['idle', 'listening', 'speaking', 'working', 'waiting'];

/* Navy on the room, the brighter blue on a white ground, and the still of each for reduced motion. */
export function mascotFace(
  state: MascotState,
  { light = false, still = false }: { light?: boolean; still?: boolean } = {},
): string {
  return `/mute/mascot/${state}${light ? '-light' : ''}${still ? '-still' : ''}.svg`;
}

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
  if (turn.listening) return 'listening';
  if (turn.speaking) return 'speaking';
  if (turn.working) return 'working';
  if (turn.waiting) return 'waiting';
  return 'idle';
}

export function MascotPanel({
  state = 'idle',
  light = false,
  word,
  className,
}: {
  state?: MascotState;
  /** The brighter face, for a ground that is white rather than the room. */
  light?: boolean;
  /** Override the word; by default it is the state's own. */
  word?: string;
  className?: string;
}) {
  const settled: MascotState = STATES.includes(state) ? state : 'idle';
  const [still, setStill] = useState(() => prefersReducedMotion());
  useEffect(() => {
    const query = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    if (!query) return;
    const apply = () => setStill(query.matches);
    apply();
    query.addEventListener?.('change', apply);
    return () => query.removeEventListener?.('change', apply);
  }, []);
  return (
    <div className={className ? `mascot-panel ${className}` : 'mascot-panel'} data-state={settled}>
      <span className="mascot-panel-face">
        <img
          src={mascotFace(settled, { light, still })}
          alt=""
          draggable={false}
          width={96}
          height={96}
        />
        <span className="mascot-panel-dot" aria-hidden="true" />
      </span>
      <span className="mascot-panel-word" role="status">
        {word ?? WORDS[settled]}
      </span>
    </div>
  );
}
