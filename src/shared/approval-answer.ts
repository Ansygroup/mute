// What answering an approval card starts.
//
// A card raised inside a turn resumes that turn. A card raised by background work has no turn
// Behind it at all (composition raises it with turnId null), so a yes there has to start its own
// Work: a background turn in a fresh session, because queueing it into the owner's chat session
// Would put it behind whatever they are saying, and it has no parent to inherit.

export interface ApprovalAnswerRow {
  turnId: string | null;
  turnBackground: boolean | null;
  turnSessionId: string | null;
}

export interface ApprovalAnswerTarget {
  source: 'approval' | 'resume';
  background: boolean;
  sessionId: string | null;
  parentTurnId: string | null;
}

export function approvalAnswerTarget(row: ApprovalAnswerRow): ApprovalAnswerTarget {
  if (row.turnId === null)
    return { source: 'approval', background: true, sessionId: null, parentTurnId: null };
  return {
    source: 'resume',
    background: Boolean(row.turnBackground),
    sessionId: row.turnSessionId,
    parentTurnId: row.turnId,
  };
}
