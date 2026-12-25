// Whether a message has to wait for the model on this computer, and what to tell the owner while it
// Does. Pure, so the decision is tested without a database: the turn path asks this and nothing else.
//
// The rule is narrow on purpose. A hold is only for the window where a road is coming and is not
// Here yet. An install with a model of its own never waits, a model that is ready never waits, and a
// Road that has stopped trying is not a wait either: that turn must fail with the phase's own
// Sentence, because a held turn that never runs cannot be told apart from a slow one.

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

/**
 * What to tell the owner when there is no road and none is coming, or undefined when the message may
 * be accepted.
 *
 * The gate on the message route asks this, and it has to agree with the hold exactly: a phase that
 * holds must not refuse, and a phase that refuses must not hold. Writing both here is what keeps
 * them one decision rather than two that drift.
 */
export function refusalFor(input: {
  configured: boolean;
  local?: { phase?: string; message?: string } | undefined;
}): string | undefined {
  if (input.configured) return undefined;
  if (holdForModel(input)) return undefined;
  const phase = input.local?.phase;
  // A model that is running is a road: the keyless row points at it, and the turn it carries needs
  // no provider of the owner's own. Refusing here was the hole that made a ready keyless install
  // answer nothing at all, which is the one state this whole road exists for.
  if (phase === 'ready') return undefined;
  const said = input.local?.message?.trim();
  // A road that stopped trying says why in its own words: that sentence is the person's only clue.
  if ((phase === 'failed' || phase === 'cannot-run') && said) return said;
  return 'Add an AI provider in Settings, or turn on the free tier, before starting a conversation.';
}

/**
 * The turn the held line belongs to: the newest turn, and only when it is the one waiting on the
 * model.
 *
 * The array is newest-first, which is the order the server builds it in (app.ts: `turns: [...turns.
 * rows, ...olderTurns]`, and `turns.rows` is `ORDER BY u.created_at DESC`), and nothing on the client
 * reorders it: src/web/app.tsx reads `state.turns[0]` as the current turn and feedback-diagnostics
 * reverses it to get the other order. So the newest turn is `turns[0]`.
 *
 * The page used to take the newest *waiting* turn anywhere in the list, which drew a hold over a
 * question or an approval that happened to be waiting while the phase was still downloading - the
 * body of the change that introduced it said those were excluded, and nothing implemented the
 * exclusion. Only the newest turn can be the one a person is waiting on, and only a `model` reason
 * can be the model's hold.
 */
export function heldTurnOf<T extends { status?: string; waitingReason?: string | null }>(
  turns: readonly T[],
): T | undefined {
  const newest = turns[0];
  return newest?.status === 'waiting' && newest.waitingReason === 'model' ? newest : undefined;
}
