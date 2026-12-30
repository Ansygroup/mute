import type { CallDecision } from './pending-call.ts';

// Whether a turn the last process left running may continue by itself.
// The runtime already knows what to do with a call that was in flight; this decides only
// Whether handing the turn back to it is safe without asking the owner first.
// A turn that started an outside action is never resumed here: its result is unknown, and the
// The owner is the one who checks what landed.

export type RestartRefusal =
  'already-answered' | 'already-resumed' | 'outside-action' | 'call-in-flight' | 'unknown-calls';

export type RestartDecision =
  { resume: true } | { resume: false; refusal: RestartRefusal; calls: string[] };

export function restartDecision(input: {
  answered?: boolean;
  resumedAfterRestart: boolean;
  /**
   * Nothing ran, something ran, or something may have: only 'none' may resume. A string 'none' is
   * truthy, so this is compared explicitly - the old boolean test would refuse every interrupted
   * turn if it were left as a truthiness check.
   */
  outsideAction: 'none' | 'ran' | 'unknown';
  decisions: ReadonlyArray<{ call: { tool: string }; decision: CallDecision }>;
}): RestartDecision {
  // A turn whose reply is already committed has answered the owner. Running it again would say the
  // same thing twice, and telling him it was interrupted would be a lie about a turn that finished
  // its answer. This is decided before anything else it had in flight, because nothing in flight
  // can make a second answer right.
  if (input.answered) return { resume: false, refusal: 'already-answered', calls: [] };
  if (input.resumedAfterRestart) return { resume: false, refusal: 'already-resumed', calls: [] };
  if (input.outsideAction !== 'none')
    return { resume: false, refusal: 'outside-action', calls: [] };
  const blocked = input.decisions.filter(
    ({ decision }) => decision.kind === 'ask' || decision.kind === 'refuse',
  );
  if (blocked.length)
    return {
      resume: false,
      refusal: 'call-in-flight',
      calls: blocked.map(({ call }) => call.tool),
    };
  return { resume: true };
}
