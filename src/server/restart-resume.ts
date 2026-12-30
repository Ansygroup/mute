import type { Pool } from 'pg';
import { restartDecision, type RestartDecision } from '../shared/auto-resume.ts';
import type { CallDecision } from '../shared/pending-call.ts';

// A turn still marked running when the process starts again is work the last process left behind.
// This reads what that turn had in flight, and says per turn whether it may continue by itself.
// The reading is a query, so the decision can be tested against PostgreSQL and reasoned about
// Without a runtime.

export type PlannedRestart = {
  turnId: string;
  threadId: string;
  decision: RestartDecision;
};

export type PendingCallReader = (
  turnId: string,
) => Promise<Array<{ call: { tool: string }; decision: CallDecision }>>;

export async function planRestarts(options: {
  database: Pick<Pool, 'query'>;
  ownerId: string;
  decide: PendingCallReader;
}): Promise<PlannedRestart[]> {
  const { rows } = await options.database.query<{
    id: string;
    thread_id: string;
    restart_resumes: number;
    outside_action: 'none' | 'ran' | 'unknown';
    answered: boolean;
  }>(
    /*
     * Only a turn still marked running is re-planned. A turn waiting on the model on this computer
     * (`status='waiting'`, `waiting_reason='model'`) is not running and must not be resumed here: its
     * road may still be coming, and `releaseHeldTurns` is the only thing that settles it, once, with
     * the phase's answer. That is why the filter is on `status='running'` and not on `<>'succeeded'`.
     */
    `SELECT u.id,u.thread_id,u.restart_resumes,u.answered_at IS NOT NULL AS answered,
       CASE
         WHEN u.outside_action_at IS NOT NULL THEN 'unknown'
         WHEN EXISTS (
           SELECT 1 FROM approvals a WHERE a.owner_id=u.owner_id
             AND a.status IN ('confirmed','executing','uncertain')
             AND (a.turn_id=u.id OR a.execution_turn_id=u.id)) THEN 'unknown'
         WHEN EXISTS (
           SELECT 1 FROM approvals a WHERE a.owner_id=u.owner_id
             AND (a.status='completed' OR (a.status='resolved' AND COALESCE(a.resolved_outcome,'')<>'did_not_run'))
             AND (a.turn_id=u.id OR a.execution_turn_id=u.id)) THEN 'ran'
         ELSE 'none'
       END AS outside_action
     FROM turns u WHERE u.owner_id=$1 AND u.status='running' ORDER BY u.created_at,u.id`,
    [options.ownerId],
  );
  const planned: PlannedRestart[] = [];
  for (const row of rows) {
    const decisions = await options.decide(row.id).catch(() => null);
    planned.push({
      turnId: row.id,
      threadId: row.thread_id,
      // Answered before the process went away: there is nothing to continue and nothing to ask.
      decision: row.answered
        ? { resume: false, refusal: 'already-answered', calls: [] }
        : decisions === null
          ? { resume: false, refusal: 'unknown-calls', calls: [] }
          : restartDecision({
              resumedAfterRestart: Number(row.restart_resumes) > 0,
              outsideAction: row.outside_action,
              decisions,
            }),
    });
  }
  return planned;
}

// Puts the same turn back in the queue, so it keeps its messages, its session and the pending
// Call rows the runtime reads when it continues. A turn is resumed this way at most once.
export async function requeueRestartedTurn(options: {
  database: Pick<Pool, 'query'>;
  ownerId: string;
  turnId: string;
}): Promise<boolean> {
  const { rowCount } = await options.database.query(
    `UPDATE turns SET status='queued',restart_resumes=restart_resumes+1,started_at=NULL,
       lease_expires_at=NULL,fence_token=fence_token+1,start_after=NULL,waiting_reason=NULL
     WHERE id=$1 AND owner_id=$2 AND status='running' AND restart_resumes=0`,
    [options.turnId, options.ownerId],
  );
  return Boolean(rowCount);
}
