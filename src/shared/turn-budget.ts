/**
 * How many model calls a turn has actually made, and the point where it stops.
 *
 * `turnCallCap` (src/providers/pi/turn-calls.ts) says how many a turn may make. This is the
 * counter that makes that number true: it is spent at the one place every attempt passes
 * through, so a retry, a fallback or an internal call cannot slip past it.
 *
 * Measured 2026-12-14 on the real server: with the cap at one, a keyless turn spent eight model
 * calls, because the cap was only consulted when a message came back asking for a tool. A call
 * that fails never asks for a tool, so it never counted. The provider had said "come back in 864
 * seconds" and the turn asked it again three more times inside that window.
 */
export class TurnCallCapExceeded extends Error {
  constructor(
    readonly calls: number,
    readonly cap: number,
    /** What failed before the cap was reached, when that is the real cause. */
    readonly workspaceFailure?: string,
    /** The provider's own refusal, when that is what stopped the turn. */
    readonly providerLimit?: string,
  ) {
    super(
      workspaceFailure
        ? `The workspace failed first: ${workspaceFailure} That is why this turn could not finish, not the number of model calls. Nothing was answered. Restart Mute and send the request again.`
        : providerLimit
          ? `${providerLimit} Nothing was answered. Send the request again when the wait is over, or add a key in Settings so a turn is not counted.`
          : `This turn made ${calls} model calls and the free tier allows ${cap}. Nothing was answered. Send the request again in a few minutes, or add a key in Settings so a turn is not counted.`,
    );
    this.name = 'TurnCallCapExceeded';
  }
}

export type TurnCallBudget = {
  readonly calls: number;
  /** Count one attempt. Throws when the turn has already made as many as it may. */
  spend: () => void;
};

export function turnCallBudget(
  cap: number,
  workspaceFailureSince?: () => string | undefined,
  providerLimitSince?: () => string | undefined,
): TurnCallBudget {
  let calls = 0;
  return {
    get calls() {
      return calls;
    },
    spend() {
      calls += 1;
      if (calls > cap)
        throw new TurnCallCapExceeded(
          calls,
          cap,
          workspaceFailureSince?.(),
          providerLimitSince?.(),
        );
    },
  };
}
