// What answering an approval card starts.
//
// A card raised inside a turn resumes that turn. A card raised by background work has no turn
// behind it at all (composition raises it with turnId null), so a yes there has to start its own
// work: a background turn in a fresh session, because queueing it into the owner's chat session
// would put it behind whatever they are saying, and it has no parent to inherit.
//
// Both are a resume. A source of its own would lose the three things that key off the sources
// already there: the failure line turn-chain owes an approved action, the ledger's "Ran an action
// you approved" label, and the owner-activity check that decides whether the turn was his own.

export interface ApprovalAnswerRow {
  turnId: string | null;
  turnBackground: boolean | null;
  turnSessionId: string | null;
}

export interface ApprovalAnswerTarget {
  source: 'resume';
  background: boolean;
  sessionId: string | null;
  parentTurnId: string | null;
}

export function approvalAnswerTarget(row: ApprovalAnswerRow): ApprovalAnswerTarget {
  if (row.turnId === null)
    return { source: 'resume', background: true, sessionId: null, parentTurnId: null };
  return {
    source: 'resume',
    background: Boolean(row.turnBackground),
    sessionId: row.turnSessionId,
    parentTurnId: row.turnId,
  };
}
