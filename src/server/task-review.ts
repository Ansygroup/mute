import type { Pool } from 'pg';
import { projectOfKey } from './task-handoff.ts';
import { reviewWork } from './project-review.ts';

/*
 * The same review the project loop runs, for every other task. A task that says it finished and
 * names nothing that shows it gets one more pass with the defect in front of it; after that the
 * verdict is failed and the task is left alone. Two reviews and a time window keep the loop from
 * becoming the thing it was meant to fix: a task that keeps reopening and never lands.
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
  options: { limit?: number; windowMs?: number; now?: number } = {},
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
  const { defects } = reviewWork(row.result);
  const verdict = taskVerdict({
    defects: defects.length,
    reviews: row.review_count,
    elapsedMs: (options.now ?? Date.now()) - row.created_at.getTime(),
    ...(options.limit === undefined ? {} : { limit: options.limit }),
    ...(options.windowMs === undefined ? {} : { windowMs: options.windowMs }),
  });
  if (verdict === 'done') return none;
  const detail = defects.map((defect) => defect.detail).join(' ');
  if (verdict === 'failed') {
    await pool.query(
      `UPDATE tasks SET review_count=review_count+1,review_verdict='failed',updated_at=now()
       WHERE id=$1 AND owner_id=$2 AND state='done'`,
      [taskId, ownerId],
    );
    return { verdict, defects: defects.map((defect) => defect.detail), reopened: false };
  }
  const note = `Review: ${detail}`.slice(0, 500);
  const reopened = await pool.query(
    `UPDATE tasks SET review_count=review_count+1,review_verdict='needs-work',state='open',
       closed_at=NULL,next_check=now(),revision=revision+1,brief=left(brief || E'\\n' || $3,20000),
       updated_at=now()
     WHERE id=$1 AND owner_id=$2 AND state='done'`,
    [taskId, ownerId, note],
  );
  return {
    verdict,
    defects: defects.map((defect) => defect.detail),
    reopened: (reopened.rowCount ?? 0) > 0,
  };
}
