/**
 * Whether a pause may wait for the end of the batch instead of stopping the turn now.
 *
 * Only a question may defer. An approval or a credentials request that deferred would let the rest
 * of the batch run after the owner was asked: the card sits waiting for an answer while actions
 * keep executing behind it. No caller defers an approval today, and this is what keeps that true.
 */
export function defersPause(reason: string, deferred: boolean | undefined): boolean {
  if (!deferred) return false;
  return reason !== 'approval' && reason !== 'credentials';
}
