import type { CallDecision } from './pending-call.ts';

// Whether a turn the last process left running may continue by itself.
// The runtime already knows what to do with a call that was in flight; this decides only
// Whether handing the turn back to it is safe without asking the owner first.
// A turn that started an outside action is never resumed here: its result is unknown, and the
// The owner is the one who checks what landed.

export type RestartRefusal =
  'already-resumed' | 'outside-action' | 'call-in-flight' | 'unknown-calls';

export type RestartDecision =
  { resume: true } | { resume: false; refusal: RestartRefusal; calls: string[] };

export function restartDecision(input: {
  resumedAfterRestart: boolean;
  outsideAction: boolean;
  decisions: ReadonlyArray<{ call: { tool: string }; decision: CallDecision }>;
}): RestartDecision {
  if (input.resumedAfterRestart) return { resume: false, refusal: 'already-resumed', calls: [] };
  if (input.outsideAction) return { resume: false, refusal: 'outside-action', calls: [] };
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
