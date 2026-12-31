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
    /** True when internal work, not the owner's answer, is what ran out. */
    readonly internal = false,
  ) {
    super(
      internal
        ? /*
           * The owner did not ask for this call. Naming the model count here, or offering a key,
           * tells them to fix something that was never their fault: the turn spent its own
           * allowance on compaction before it could answer. Measured 2026-12-31: a keyless turn
           * whose first call was a summariser told the owner "this turn made 2 model calls and the
           * free tier allows 1", which is true and useless.
           */
          'The turn could not finish. Send the request again in a moment.'
        : workspaceFailure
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
  /** Internal attempts the turn has made: compaction, memory-select, titling. */
  readonly internalCalls: number;
  /**
   * Count one attempt. Throws when the turn has already made as many as it may.
   *
   * `internal` work draws on its own allowance and never takes the answer's slot. Measured
   * 2026-12-31 on the keyless road: the turn's first call was the summariser, it spent the one
   * call the free tier allows, and the owner's question was never asked of a model at all. The
   * two kinds are counted apart because they are paid for apart: the owner is owed one answer
   * whatever the turn does to tidy its own history.
   */
  spend: (kind?: TurnCallKind) => void;
};

export type TurnCallKind = 'answer' | 'internal';

export function turnCallBudget(
  cap: number,
  workspaceFailureSince?: () => string | undefined,
  providerLimitSince?: () => string | undefined,
  /** How many internal attempts a turn may make. Zero means internal work waits for the next turn. */
  internalCap = 0,
): TurnCallBudget {
  let calls = 0;
  let internalCalls = 0;
  return {
    get calls() {
      return calls;
    },
    get internalCalls() {
      return internalCalls;
    },
    spend(kind: TurnCallKind = 'answer') {
      if (kind === 'internal') {
        internalCalls += 1;
        if (internalCalls > internalCap)
          throw new TurnCallCapExceeded(internalCalls, internalCap, undefined, undefined, true);
        return;
      }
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
