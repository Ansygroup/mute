// Whether a message has to wait for the model on this computer, and what to tell the owner while it
// does. Pure, so the decision is tested without a database: the turn path asks this and nothing else.
//
// The rule is narrow on purpose. A hold is only for the window where a road is coming and is not
// here yet. An install with a model of its own never waits, a model that is ready never waits, and a
// road that has stopped trying is not a wait either: that turn must fail with the phase's own
// sentence, because a held turn that never runs cannot be told apart from a slow one.

export interface ModelHold {
  /** What to tell the owner now, in the phase's own words where it has any. */
  message: string;
  /** The phase the turn is waiting on, for the surface to show beside the message. */
  phase: string;
}

/** Phases where a turn waits: the road is coming and is not here yet. */
const pending = new Set(['waiting', 'downloading', 'starting']);

/** Phases where a turn must not wait: it is ready, not wanted, or has stopped trying. */
const settled = new Set(['ready', 'off', 'cannot-run', 'failed']);

export function holdForModel(input: {
  /** Whether the owner has a model connection of their own. A key means nothing to wait for. */
  configured: boolean;
  /** The model on this computer, as the server reports it. */
  local?: { phase?: string; message?: string } | undefined;
}): ModelHold | undefined {
  if (input.configured) return undefined;
  const phase = input.local?.phase;
  if (!phase || settled.has(phase) || !pending.has(phase)) return undefined;
  return {
    phase,
    message:
      input.local?.message?.trim() ||
      'The model for this computer is still being set up. Your message is saved, and I will answer it as soon as it is ready.',
  };
}
