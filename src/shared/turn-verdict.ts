/*
 * What a turn's row is allowed to say.
 *
 * Measured 2026-12-25: in one day the same failure appeared five times in different clothes, and
 * every one of them was a row saying something untrue about what happened. A turn that gave up was
 * recorded as succeeded; a turn that stopped for an approval was recorded as failed; a turn that
 * answered stayed recorded as running; a task was closed by a turn that had not finished; a click
 * submitted a total the owner never approved while the record called it the same checkout.
 *
 * Each of those was a status that disagreed with a row that already existed. This compares the two,
 * so the disagreement is named instead of being fixed one guard at a time.
 *
 * The verdict may only weaken a claim, never strengthen one: it can turn a succeeded turn into a
 * failed one, a failed one into a waiting one, or close a turn the runtime never closed. It never
 * turns a failure into a success, because the cause of that failure is a fact the rows do not carry.
 */
export type TurnStepKind = 'tool' | 'reply' | 'approval' | 'stop';
export type TurnStepState = 'succeeded' | 'failed' | 'waiting' | 'cancelled';
export type TurnStatus = 'succeeded' | 'failed' | 'waiting' | 'cancelled' | 'interrupted';

export interface TurnStep {
  kind: TurnStepKind;
  state: TurnStepState;
  /** What the step says went wrong or what it waits for, when it says anything. */
  cause?: string;
}

export interface TurnVerdict {
  status: TurnStatus;
  /** Set only when the steps do not support the reported status. */
  disagreement?: string;
  /** True when the steps contradict each other, so the status is the conservative one. */
  unresolved?: boolean;
}

/** A turn the owner or the lease already ended keeps its own word. */
const settled = new Set<string>(['cancelled', 'interrupted']);

export function turnVerdict(steps: readonly TurnStep[], reported: string): TurnVerdict {
  if (steps.length === 0) return { status: reported as TurnStatus };
  if (settled.has(reported)) return { status: reported as TurnStatus };

  const waiting = steps.filter((step) => step.state === 'waiting');
  const failed = steps.filter((step) => step.state === 'failed');
  const replied = steps.some((step) => step.kind === 'reply' && step.state === 'succeeded');
  const failure = failed[0]?.cause;
  const waited = waiting[0]?.cause;

  if (waiting.length > 0) {
    if (failed.length > 0)
      return {
        status: 'waiting',
        unresolved: true,
        disagreement: `One step is waiting (${waited ?? 'no cause recorded'}) and another failed (${failure ?? 'no cause recorded'}), so the turn is recorded waiting until the owner answers.`,
      };
    if (reported === 'waiting') return { status: 'waiting' };
    return {
      status: 'waiting',
      disagreement: `A step is waiting on the owner (${waited ?? 'no cause recorded'}), so the turn is recorded waiting, not ${reported}.`,
    };
  }

  if (failed.length > 0) {
    if (replied && !failure)
      return {
        status: 'failed',
        unresolved: true,
        disagreement:
          'A step failed with no cause recorded and the turn answered anyway, so the turn is recorded failed.',
      };
    if (reported === 'succeeded')
      return {
        status: 'failed',
        disagreement: `A step failed (${failure ?? 'no cause recorded'}), so a succeeded turn would be a record the rows do not support.`,
      };
    return { status: reported as TurnStatus };
  }

  if (replied) {
    if (reported === 'succeeded') return { status: 'succeeded' };
    if (reported === 'running' || reported === 'queued')
      return {
        status: 'succeeded',
        disagreement: `The turn answered and no step failed, so it is recorded succeeded, not ${reported}.`,
      };
    return { status: reported as TurnStatus };
  }

  if (reported === 'succeeded')
    return {
      status: 'failed',
      unresolved: true,
      disagreement:
        'The turn is recorded succeeded and its steps record no reply and no failure, so it is recorded failed until a row says otherwise.',
    };

  return { status: reported as TurnStatus };
}
