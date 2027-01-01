import '../design/mascot-panel.css';

/*
 * The mascot over the transcript: the face that is always there, and the word under it.
 *
 * It is the product's face rather than a status card: no glass, no accent, no control, and no
 * colour carrying a meaning - the state is in the word, and the dot only says whether the face is
 * at rest or moving. It takes no fixed position, so it belongs to the column it sits in and can
 * never cover the composer.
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

export function MascotPanel({
  state = 'idle',
  light = false,
  word,
  className,
}: {
  state?: MascotState;
  /** The light face, for a ground that is white rather than the room. */
  light?: boolean;
  /** Override the word; by default it is the state's own. */
  word?: string;
  className?: string;
}) {
  const settled = STATES.includes(state) ? state : 'idle';
  return (
    <div className={className ? `mascot-panel ${className}` : 'mascot-panel'} data-state={settled}>
      <span className="mascot-panel-face">
        <img
          src={`/mute/${settled}${light ? '-light' : ''}.png`}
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
