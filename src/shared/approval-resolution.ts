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
 *
 * Both readings live in `renewsAfter` and nowhere else: the card's words are built from it and the
 * store's query is given the outcomes it admits, so a sentence the owner reads and a row the store
 * lets through cannot disagree.
 */
export type ResolutionOutcome = 'ran' | 'did_not_run';

/** Every word a person can report, in the order the card offers them. */
export const resolutionOutcomes: readonly ResolutionOutcome[] = ['ran', 'did_not_run'];

/** The only two words a person can report, and the guard the store asks before it writes one. */
export function isResolutionOutcome(value: unknown): value is ResolutionOutcome {
  return (resolutionOutcomes as readonly unknown[]).includes(value);
}

/**
 * Whether the same action may be asked for again after this resolution.
 *
 * This is the one place the two facts are told apart: the card's sentences and the store's renewal
 * query both read it, so neither can promise something the other refuses.
 */
export function renewsAfter(outcome: ResolutionOutcome): boolean {
  return outcome === 'did_not_run';
}

/** The outcomes that let the same action be asked again: the list the store's query is given. */
export function renewingOutcomes(): ResolutionOutcome[] {
  return resolutionOutcomes.filter(renewsAfter);
}

/** The short label for an outcome: the card's title, and the words on its two buttons. */
export function resolutionLabel(outcome: ResolutionOutcome): string {
  return renewsAfter(outcome) ? 'It did not run' : 'It ran';
}

export interface ApprovalResolution {
  outcome: ResolutionOutcome;
  at: string;
  note?: string;
}

/** What the card says once the owner has checked, in his own act and not Mute's guess. */
export function resolutionLine(resolution: ApprovalResolution): string {
  const what = renewsAfter(resolution.outcome)
    ? 'It did not run. You can ask again.'
    : 'It ran. Do not ask for it again.';
  return `You checked this. ${what}`;
}

/** What the card says the moment his answer is saved, before the thread is read again. */
export function recordedLine(outcome: ResolutionOutcome): string {
  return renewsAfter(outcome)
    ? 'Recorded: it did not run. Ask for it again when you want it.'
    : 'Recorded: it ran. Mute will not ask for it again.';
}
