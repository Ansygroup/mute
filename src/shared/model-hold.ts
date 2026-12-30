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
const pending = new Set(['waiting', 'downloading', 'starting', 'loading']);

/** Phases where a turn must not wait: it is ready, not wanted, or has stopped trying. */
const settled = new Set(['ready', 'off', 'reasoning-only', 'cannot-run', 'failed']);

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
  if ((phase === 'failed' || phase === 'cannot-run' || phase === 'reasoning-only') && said)
    return said;
  return 'Add an AI provider in Settings, or turn on the free tier, before starting a conversation.';
}

/** Phases where a turn can start now, or will start as soon as the road is ready. */
const carrying = new Set([
  'not-installed',
  'waiting',
  'downloading',
  'starting',
  'loading',
  'ready',
]);

/**
 * Whether a conversation can begin at all: the owner has a provider, or the road on this computer
 * has not given up.
 *
 * This is the flag the composer reads, so it answers for both halves of the keyless road: a ready
 * model carries a turn, and a road that is still coming carries a message the turn path holds until
 * it is. Only the phases that have stopped trying answer no, because a person who cannot send
 * anything has to be told why rather than handed a box that does nothing.
 *
 * It is a function rather than an expression inside `composition.ts` so a test can hold it: the
 * expression this replaces could be reverted to "the owner has a provider" and every existing test
 * would still pass.
 */
export function turnCanStart(input: {
  /** Whether the owner has a model connection of their own. */
  configured: boolean;
  /** The model on this computer, as the server reports it. */
  local?: { phase?: string } | undefined;
}): boolean {
  if (input.configured) return true;
  const phase = input.local?.phase;
  return phase !== undefined && carrying.has(phase);
}

/**
 * The turn the held line belongs to: the newest turn, and only when it is the one waiting on the
 * model.
 *
 * This is the same decision `turnCanStart` makes, asked of a turn instead of the phase. `turnCanStart`
 * says a turn may begin while the road is `carrying` (not-installed, waiting, downloading, starting,
 * ready); the turn path then writes the one turn it cannot answer yet as `waiting` with
 * `waitingReason: 'model'`. So a held line exists exactly where those two agree: the newest turn is
 * waiting, and it is waiting because of the model. A question or an approval that happens to be
 * waiting carries its own reason and never draws this line, and neither does an older waiting turn -
 * only the newest turn can be the one a person is looking at.
 *
 * The array is newest-first, which is the order the server builds it in (`turns.rows` is
 * `ORDER BY u.created_at DESC`) and nothing on the client reorders it. The page used to reverse the
 * list and take the newest waiting turn anywhere in it, which drew a hold over a question that
 * happened to be waiting while the model was still downloading.
 */
export function heldTurnOf<T extends { status?: string; waitingReason?: string | null }>(
  turns: readonly T[],
): T | undefined {
  const newest = turns[0];
  return newest?.status === 'waiting' && newest.waitingReason === 'model' ? newest : undefined;
}

/**
 * Whether a turn can be waiting on the model at all, so the page and the turn path cannot drift:
 * a phase that cannot carry a turn cannot be holding one either, and of the phases that can carry
 * one, only the ones the hold names (`waiting`, `downloading`, `starting` - not `ready`) hold it.
 * Written in terms of `turnCanStart` rather than beside it, so widening or narrowing that set moves
 * this with it instead of leaving two lists to disagree.
 */
export function holdsATurn(input: { configured: boolean; local?: { phase?: string } | undefined }) {
  return turnCanStart(input) && holdForModel(input) !== undefined;
}
