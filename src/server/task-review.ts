import type { Pool } from 'pg';
import { projectOfKey } from './task-handoff.ts';
import { reviewWork } from './project-review.ts';
import type { ClaimDefect } from './task-verify.ts';

/*
 * The same review the project loop runs, for every other task. A task that says it finished and
 * names nothing that shows it gets one more pass with the defect in front of it; after that the
 * verdict is failed and the task is left alone. Two reviews and a time window keep the loop from
 * becoming the thing it was meant to fix: a task that keeps reopening and never lands.
 *
 * Words are not proof, so the caller can hand in a check that reads the file system and the repo.
 * What it finds counts as a defect in the same way a missing file name does.
 */

export const taskReviewLimit = 2;
export const taskReviewWindowMs = 30 * 60_000;

export type TaskVerdict = 'done' | 'needs-work' | 'failed';

export function taskVerdict(input: {
  defects: number;
  reviews: number;
  elapsedMs: number;
  limit?: number;
  windowMs?: number;
}): TaskVerdict {
  if (input.defects === 0) return 'done';
  if (input.reviews + 1 >= (input.limit ?? taskReviewLimit)) return 'failed';
  if (input.elapsedMs >= (input.windowMs ?? taskReviewWindowMs)) return 'failed';
  return 'needs-work';
}

export type TaskReview = { verdict: TaskVerdict; defects: string[]; reopened: boolean };

const none: TaskReview = { verdict: 'done', defects: [], reopened: false };

export async function reviewTaskClose(
  pool: Pick<Pool, 'query'>,
  ownerId: string,
  taskId: string,
  options: {
    limit?: number;
    windowMs?: number;
    now?: number;
    verify?: (input: {
      taskId: string;
      result: string;
      since: number;
      until: number;
    }) => Promise<ClaimDefect[]>;
  } = {},
): Promise<TaskReview> {
  const row = (
    await pool.query<{
      state: string;
      result: string;
      activity_key: string | null;
      review_count: number;
      created_at: Date;
    }>(
      'SELECT state,result,activity_key,review_count,created_at FROM tasks WHERE id=$1 AND owner_id=$2',
      [taskId, ownerId],
    )
  ).rows[0];
  if (!row || row.state !== 'done') return none;
  // A project item has its own review, which reopens the memory entry the loop picks up again.
  if (projectOfKey(row.activity_key)) return none;
  const now = options.now ?? Date.now();
  const { defects: wording } = reviewWork(row.result);
  const checked = options.verify
    ? await options
        .verify({ taskId, result: row.result, since: row.created_at.getTime(), until: now })
        .catch(() => [] as ClaimDefect[])
    : [];
  const defects = [...wording.map((defect) => defect.detail), ...checked.map((one) => one.detail)];
  if (defects.length === 0) return none;
  // Only a claim a machine could check is worth a second pass. A note that says it did something
  // and names nothing is recorded as failed and left closed: reopening an errand would repeat the
  // action it already took, and the owner never asked for that.
  const verdict =
    checked.length === 0
      ? 'failed'
      : taskVerdict({
          defects: defects.length,
          reviews: row.review_count,
          elapsedMs: now - row.created_at.getTime(),
          ...(options.limit === undefined ? {} : { limit: options.limit }),
          ...(options.windowMs === undefined ? {} : { windowMs: options.windowMs }),
        });
  const note = defects
    .slice(0, 5)
    .map((defect) => `Review: ${defect}`.slice(0, 300))
    .join('\n');
  if (verdict === 'failed') {
    await pool.query(
      `UPDATE tasks SET review_count=review_count+1,review_verdict='failed',
         brief=left(brief || E'\n' || $3,20000),updated_at=now()
       WHERE id=$1 AND owner_id=$2 AND state='done'`,
      [taskId, ownerId, note],
    );
    return { verdict, defects, reopened: false };
  }
  const reopened = await pool.query(
    `UPDATE tasks SET review_count=review_count+1,review_verdict='needs-work',state='open',
       closed_at=NULL,next_check=now(),revision=revision+1,brief=left(brief || E'\\n' || $3,20000),
       updated_at=now()
     WHERE id=$1 AND owner_id=$2 AND state='done'`,
    [taskId, ownerId, note],
  );
  return { verdict, defects, reopened: (reopened.rowCount ?? 0) > 0 };
}
