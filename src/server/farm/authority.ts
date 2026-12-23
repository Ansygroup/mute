import { classificationOf, decideToolCall, type ToolCallDecision } from '../../shared/autonomy.ts';

/*
 * What one worker of a farm may do.
 *
 * The permission belongs to the run, not to the worker. A worker turn carries no standing of its
 * own: it is a turn with nobody behind it, and the only thing that lets it reach outside is a
 * permit the owner gave the run when he asked for the work. A hundred workers share those permits,
 * so a farm can never do more than the one agent the owner was talking to could have done, and
 * adding a worker adds no authority at all.
 */

/** One thing the owner allowed this run to do, and how many times. */
export interface Permit {
  action: string;
  target: string;
  remaining: number;
  expiresAt: number;
}

export interface PermitStore {
  /** Takes one use from the permit for this action and target, or nothing when the run holds none. */
  take(action: string, target: string, now: number): Promise<{ expiresAt: number } | undefined>;
  /** Records that a worker wanted something the run does not hold, so the owner hears it once. */
  note(request: { action: string; target: string; reason: string }): Promise<void>;
}

export interface WorkerCall {
  tool: string;
  target: string;
  now?: number;
}

/*
 * The gate's decision, plus the line the worker should be told when the run holds no permit.
 * An intersection rather than an interface: ToolCallDecision is a union of two shapes, and a type
 * cannot extend a union.
 */
export type WorkerCallDecision = ToolCallDecision & { needsOwner?: string };

/**
 * The one decision every worker tool call passes through.
 *
 * It is the same gate as any other turn's (`decideToolCall`), called with the turn kind a worker
 * actually has, and a permit in place of an approval. Reading the tool's classification rather
 * than its name is what makes a tool added tomorrow decided rather than guessed at.
 */
export async function decideWorkerCall(
  store: PermitStore,
  call: WorkerCall,
): Promise<WorkerCallDecision> {
  const now = call.now ?? Date.now();
  const classification = classificationOf(call.tool);
  // Nothing a worker does without a permit is worth a row: reads and writes inside its own
  // workspace are what the whole farm is for.
  if (classification === 'unattended')
    return decideToolCall({ tool: call.tool, turnKind: 'initiative', target: call.target, now });
  // A tool no approval can buy stays refused, and the worker is told that rather than asked to wait.
  if (classification === 'never')
    return decideToolCall({ tool: call.tool, turnKind: 'initiative', target: call.target, now });
  const permit = await store.take(call.tool, call.target, now);
  if (!permit) {
    const reason = `The run holds no permit for ${call.tool} on ${call.target || 'an unnamed target'}.`;
    await store.note({ action: call.tool, target: call.target, reason });
    return {
      allow: false,
      reason: `${reason} The owner has to give the run that permission, or the worker does it without it.`,
      needsOwner: reason,
    };
  }
  return decideToolCall({
    tool: call.tool,
    turnKind: 'initiative',
    target: call.target,
    approval: { action: call.tool, target: call.target, expiresAt: permit.expiresAt, used: false },
    now,
  });
}

/** The permits a run was started with, read as the list the owner was shown. */
export function describePermits(permits: readonly Permit[]): string {
  if (!permits.length)
    return 'No permits: this run may read and work in its own space, and nothing else.';
  return permits
    .map((permit) => `${permit.action} on ${permit.target} (${permit.remaining} left)`)
    .join(', ');
}
