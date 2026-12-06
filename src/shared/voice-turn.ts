// Who holds the conversation floor, and when a turn is over.
//
// A hands-free conversation has no button.
// The microphone stays open and the end of speech starts the reply.
// The reply stops the moment the person speaks again.
// A state machine plus an energy gate, so the web client and the server agree.

export type TurnState = 'idle' | 'listening' | 'thinking' | 'speaking';

export type TurnEvent =
  | 'speech'
  | 'silence'
  | 'replyStart'
  | 'replyEnd'
  | 'cancel'
  | 'start';

export interface TurnStep {
  state: TurnState;
  /** True when this event took the floor away from a reply that was playing. */
  interrupted: boolean;
}

export function stepTurn(state: TurnState, event: TurnEvent): TurnStep {
  const stay = (next: TurnState = state): TurnStep => ({ state: next, interrupted: false });
  switch (event) {
    case 'start':
      return stay('listening');
    case 'cancel':
      return stay('idle');
    case 'speech':
      // Speaking while the reply plays takes the floor back at once.
      if (state === 'speaking') return { state: 'listening', interrupted: true };
      if (state === 'idle') return stay('listening');
      return stay();
    case 'silence':
      if (state === 'listening') return stay('thinking');
      return stay();
    case 'replyStart':
      if (state === 'thinking' || state === 'listening') return stay('speaking');
      return stay();
    case 'replyEnd':
      if (state === 'speaking') return stay('listening');
      return stay();
    default:
      return stay();
  }
}

export interface GateOptions {
  /** A frame at or above this energy is speech. -40 dB in linear terms. */
  threshold?: number;
  /** Frames of speech before the turn opens; a click is one frame. */
  startFrames?: number;
  /** Silence this long ends the turn. */
  endSilenceMs?: number;
  /** Frame length the caller measures energy in. */
  frameMs?: number;
}

export const gateDefaults = {
  threshold: 0.01,
  startFrames: 2,
  endSilenceMs: 700,
  frameMs: 20,
} as const;

export type GateEvent = 'start' | 'end' | null;

/**
 * Turns a stream of frame energies into speech starts and ends. The gate opens
 * after a couple of speech frames and closes after the configured silence, so a
 * breath between words does not end the turn.
 */
export class SpeechGate {
  private speaking = false;
  private loud = 0;
  private quietMs = 0;
  private readonly options: Required<GateOptions>;

  constructor(options: GateOptions = {}) {
    this.options = { ...gateDefaults, ...options };
  }

  get open(): boolean {
    return this.speaking;
  }

  push(energy: number): GateEvent {
    const speech = energy >= this.options.threshold;
    if (!this.speaking) {
      if (!speech) {
        this.loud = 0;
        return null;
      }
      this.loud += 1;
      if (this.loud < this.options.startFrames) return null;
      this.speaking = true;
      this.quietMs = 0;
      return 'start';
    }
    if (speech) {
      this.quietMs = 0;
      return null;
    }
    this.quietMs += this.options.frameMs;
    if (this.quietMs < this.options.endSilenceMs) return null;
    this.speaking = false;
    this.loud = 0;
    this.quietMs = 0;
    return 'end';
  }

  reset(): void {
    this.speaking = false;
    this.loud = 0;
    this.quietMs = 0;
  }
}
