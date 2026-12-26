/**
 * What the owner found when he checked an action whose outcome Mute could not confirm.
 *
 * An approval whose call may have gone out is left `uncertain`: Mute will not retry it, the card says
 * "may have run, check the app", and the owner goes and looks. Until this existed, that was the end
 * of the record - he could not put what he found anywhere, and the row stayed uncertain for good,
 * which is a dead end wearing the clothes of information.
 *
 * The resolution is one of two facts, and they mean different things for the next attempt:
 *
 * - ran: the action did happen. It is finished; asking again would repeat it.
 * - did_not_run: it did not happen. Asking again is allowed, and still needs a fresh yes, because the
 *   old row was never granted and an uncertain row can never be granted.
 */
export type ResolutionOutcome = 'ran' | 'did_not_run';

export interface ApprovalResolution {
  outcome: ResolutionOutcome;
  at: string;
  note?: string;
}

export const resolutions: readonly ResolutionOutcome[] = ['ran', 'did_not_run'];

export function isResolutionOutcome(value: unknown): value is ResolutionOutcome {
  return value === 'ran' || value === 'did_not_run';
}

/**
 * Whether a row in this state lets the same action be requested again.
 *
 * Only two states end a row in a way that leaves the action undone: `expired` (nothing may run, the
 * card's own verdict) and `resolved` with `did_not_run`. Everything else blocks a repeat request:
 * `completed` and `resolved` with `ran` because it happened, and `pending`, `confirmed`, `executing`,
 * `uncertain` and `declined` because it has not been decided, is being decided, or was refused.
 */
export function renewsAfter(status: string, outcome?: string | null): boolean {
  if (status === 'expired') return true;
  if (status === 'resolved') return outcome === 'did_not_run';
  return false;
}

/** What the card says once the owner has checked, in his own act and not Mute's guess. */
export function resolutionLine(resolution: ApprovalResolution): string {
  const what =
    resolution.outcome === 'ran'
      ? 'It ran. Do not ask for it again.'
      : 'It did not run. You can ask again.';
  return `You checked this. ${what}`;
}
