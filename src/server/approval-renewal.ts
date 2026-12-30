import { renewingOutcomes } from '../shared/approval-resolution.ts';

/*
 * The query that decides whether a repeat of an action is still fenced by another row.
 *
 * A repeat may only be asked again when the row standing in its way is a resolution that says the
 * action did not run; a row resolved as `ran`, or one still pending, confirmed, executing or merely
 * declined, keeps the fence. That rule is not written here: `renewingOutcomes` supplies it as a
 * bound parameter, so the SQL carries no second copy of it that could drift from the words the card
 * shows the owner.
 */
export function renewalQuery(options: { originalId: string; ownerId: string }): {
  text: string;
  values: [string, string, string[]];
} {
  return {
    text: `SELECT 1 FROM approvals a JOIN approvals original
              ON original.id=$1 AND original.owner_id=a.owner_id AND original.thread_id=a.thread_id
            WHERE a.owner_id=$2 AND a.source_message_id=original.source_message_id
              AND a.action=original.action AND a.args=original.args
              AND a.status NOT IN ('completed','expired')
              AND NOT (a.status='resolved' AND a.resolved_outcome=ANY($3::text[])) LIMIT 1`,
    values: [options.originalId, options.ownerId, renewingOutcomes()],
  };
}
