import { batchApproval, type BatchCall } from '../shared/batch-approval.ts';
import {
  decideToolCall,
  readsOnly,
  targetOf,
  type ApprovalPort,
  type TurnKind,
} from '../shared/autonomy.ts';

/*
 * The batch rule, applied where the runtime can reach it.
 *
 * One assistant message's tool calls are the batch, and they are decided together before the first
 * of them runs. Decided call by call, a step half-executes: the reads land, the mutating call raises
 * a question, and the owner is looking at a card describing work that has already partly happened.
 *
 * `reads` is the single-call gate's own answer, not a second list of read-only names: two answers to
 * "is this a read" is how a step gets a different verdict from the call inside it.
 */
export interface BatchGateOptions {
  /** The single-call gate's answer for this call, with no new approval in hand. */
  reads(call: BatchCall): boolean;
  /** The gate's refusal in its own words, for a call no answer could ever let run. */
  refusal(call: BatchCall): string;
  /** A call no approval can buy (`pay`, `sign_in`): a card about it would be a question with no answer. */
  unanswerable(call: BatchCall): boolean;
  /** Whether an answer is already waiting for this call, asked without spending it. */
  outstanding(call: BatchCall): Promise<boolean>;
  /**
   * Raise the one question this batch needs, for the call that stopped it, and say whether a card
   * was actually placed. A turn that could not place one must not be told it asked: a card that does
   * not exist is a question nobody will answer, and a turn parked on it waits for ever.
   */
  ask(call: BatchCall): Promise<boolean>;
  /**
   * Whether this turn can ask at all. A scheduled turn cannot: nobody is in front of it, so the
   * call is refused with the gate's own sentence rather than reported as a question it raised.
   * Omitted means the old rule, one card for every kind of turn that has an owner behind it.
   */
  asks?: boolean;
}

/**
 * What every call in this step carries instead of running, when the step needs an answer nobody has
 * given yet. Undefined means the step may start.
 */
export async function batchGate(
  calls: readonly BatchCall[],
  options: BatchGateOptions,
): Promise<string | undefined> {
  const reads = new Map<BatchCall, boolean>();
  for (const call of calls) reads.set(call, options.reads(call));
  let from = 0;
  for (;;) {
    const verdict = batchApproval(calls.slice(from), (call) => reads.get(call) === true);
    if (!verdict.approval) return undefined;
    const at = from + verdict.at;
    const call = calls[at]!;
    if (options.unanswerable(call)) return options.refusal(call);
    if (!(await options.outstanding(call))) {
      if (options.asks === false) return options.refusal(call);
      if (!(await options.ask(call))) return options.refusal(call);
      return `Not run: this step asks the owner about "${call.action}" before any of it runs, so nothing in this step ran, including this call. Call it again after they answer.`;
    }
    // An answer is already waiting for this call. The ones after it in the same step are still open.
    from = at + 1;
  }
}

/**
 * One step's verdict, built from the single-call gate and the approval store the turn holds, so the
 * step and the call inside it are answered by the same rule.
 */
export async function stepApproval(request: {
  calls: readonly BatchCall[];
  turnKind: TurnKind;
  approvals?: ApprovalPort | undefined;
  turnId?: string | undefined;
  /** Whether this turn can ask the owner; see `BatchGateOptions.asks`. */
  asks?: boolean | undefined;
  /**
   * The risk floor's answer for one call: true when it cannot be undone. Omitted means nobody
   * declared it reversible, which is how the gate already treats a call nobody classified.
   */
  irreversible?: ((call: BatchCall) => boolean) | undefined;
  /**
   * The risk floor's other answer for one call: nobody could judge it, which is refused rather than
   * put to the owner. Omitted means the call was judgeable.
   */
  unjudgeable?: ((call: BatchCall) => boolean) | undefined;
  /*
   * Told when the step raised a card, which is the one thing the caller cannot read off the
   * sentence: a turn that can ask pauses on it, and a turn that cannot keeps the refusal. It is a
   * hook rather than a wider return type because every other caller wants the sentence and nothing
   * else, and nine of them read this result as a string.
   */
  onAsk?: ((call: BatchCall) => void) | undefined;
}): Promise<string | undefined> {
  const { calls, turnKind, approvals, turnId, irreversible } = request;
  const asks = request.asks ?? turnKind !== 'owner-scheduled';
  const cannotUndo = (call: BatchCall) => irreversible?.(call) !== false;
  const cannotJudge = (call: BatchCall) => request.unjudgeable?.(call) === true;
  const answer = (call: BatchCall) =>
    decideToolCall({
      tool: call.action,
      turnKind,
      target: targetOf(call.args),
      read: readsOnly(call.action, call.args),
      irreversible: cannotUndo(call),
      unjudgeable: cannotJudge(call),
      asks,
    });
  /*
   * Whether an answer could let this call run at all, asked of the gate by offering it one: a tool
   * no approval can buy, and a call that names no target, are both refused with a yes in hand, and a
   * card about either is a question the owner cannot answer.
   */
  const unanswerable = (call: BatchCall) =>
    !decideToolCall({
      tool: call.action,
      turnKind,
      target: targetOf(call.args),
      read: readsOnly(call.action, call.args),
      irreversible: cannotUndo(call),
      unjudgeable: cannotJudge(call),
      asks,
      approval: {
        action: call.action,
        target: targetOf(call.args),
        expiresAt: Number.MAX_SAFE_INTEGER,
        used: false,
      },
    }).allow;
  const outstanding = approvals?.outstanding.bind(approvals);
  return batchGate(calls, {
    reads: (call) => answer(call).allow,
    asks,
    unanswerable,
    refusal: (call) => {
      const decision = answer(call);
      return decision.allow ? '' : decision.reason;
    },
    outstanding: async (call: BatchCall) => {
      if (!outstanding) return false;
      return outstanding({
        action: call.action,
        target: targetOf(call.args),
        args: call.args ?? {},
      });
    },
    ask: async (call: BatchCall) => {
      const placed =
        (await approvals?.raise({
          action: call.action,
          target: targetOf(call.args),
          args: call.args ?? {},
          reason:
            turnKind === 'owner-scheduled'
              ? `"${call.action}" cannot be undone, and the task the owner started is waiting on his yes.`
              : `"${call.action}" reaches outside the turn and nothing of the owner's started it.`,
          ...(turnId ? { turnId } : {}),
        })) === true;
      if (placed) request.onAsk?.(call);
      return placed;
    },
  });
}
