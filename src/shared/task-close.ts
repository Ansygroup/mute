/**
 * Why a task close declined.
 *
 * A close that matches no row used to say nothing at all: the turn ended as a success and the task
 * stayed open with no line anywhere saying why. The close still refuses - the conditions on the row
 * are the project's rules and are not relaxed here - but it now says which one stopped it, so the
 * refusal can be written on the turn where the owner can read it.
 *
 * This is the naming half only: the caller reads the row it already has inside its own transaction
 * and passes it here. No second read, no re-check of anything the close just tested.
 */
export function closeDeclinedReason(
  row:
    | {
        state: string | null;
        applied_revision: number | null;
        revision: number | null;
        waiting_for: unknown;
        next_check: Date | string | null;
      }
    | undefined,
  now: number = Date.now(),
): string {
  if (!row || row.state === null) return 'no_task';
  if (row.state !== 'open') return `task_${row.state}`;
  if (row.applied_revision !== row.revision) return 'revision_not_applied';
  if (Array.isArray(row.waiting_for) && row.waiting_for.length > 0) return 'still_waiting';
  if (row.next_check && new Date(row.next_check).getTime() > now) return 'next_check_in_future';
  return 'condition_not_met';
}
