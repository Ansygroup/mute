import type { InitiativeActionVerdict } from './initiative-actions.ts';
import type { WatcherFinding } from './initiative-watchers.ts';

/*
 * C2: the check runner.
 *
 * A watcher that fires writes down what it saw. The check asks the same question again later, with
 * the same query, and the answer decides whether the action worked: the finding gone is `confirmed`,
 * the finding still there is `contradicted`, and a check that could not run is `unknown`.
 *
 * The one rule this file exists to keep: `unknown` is never success. A check that threw says nothing
 * about the world, and a system that reads silence as agreement is a system that grades itself.
 */

export type Verdict = InitiativeActionVerdict;

export interface VerifyContext {
  now: number;
  tickMs: number;
  since: Date;
}

/** A watcher's own finder, reused as its check: the same query that made the finding. */
export type Finder = (context: VerifyContext) => Promise<WatcherFinding[]>;

export interface VerifyResult {
  verdict: Verdict;
  evidence: Record<string, unknown>;
}

/** Whether a verdict may be read as the action having worked. Only `confirmed` may. */
export const countsAsSuccess = (verdict: Verdict): boolean => verdict === 'confirmed';

/**
 * Runs one check and reads it. The finder is the watcher's own, so "the same query it used to fire"
 * is a property of the wiring rather than a promise in a comment.
 */
export async function verifyFinding(
  finding: { watcher: string; key: string },
  finder: Finder,
  context: VerifyContext,
): Promise<VerifyResult> {
  let findings: WatcherFinding[];
  try {
    findings = await finder(context);
  } catch (error) {
    // Not "nothing found": the check did not run, and that is not evidence of anything.
    return {
      verdict: 'unknown',
      evidence: { error: error instanceof Error ? error.message : String(error) },
    };
  }
  const still = findings.some(
    (item) => item.watcher === finding.watcher && item.key === finding.key,
  );
  return {
    verdict: still ? 'contradicted' : 'confirmed',
    evidence: still
      ? { stillPresent: findings.find((item) => item.key === finding.key)?.evidence ?? {} }
      : { stillPresent: null },
  };
}

export interface ApplyContext extends VerifyContext {
  recordVerdict(actionId: string, verdict: Verdict, evidence: unknown): Promise<unknown>;
  reopen(finding: { watcher: string; key: string }): Promise<boolean>;
  /** The loop's own record, so a contradicted item counts toward the failure streak the guard reads. */
  recordFailure(event: {
    ts: number;
    kind: 'failed';
    project?: string;
    entryId?: string;
    detail?: string;
  }): Promise<void>;
}

/**
 * Verifies one action and applies what the verdict requires.
 *
 * Contradicted reopens the matter and writes one `failed` loop event, which is what `failureStreak`
 * (`loop-guard.ts`) counts, so a system that keeps being wrong stops instead of trying forever.
 * Unknown writes the verdict and nothing else: no reopen, no streak, no success.
 */
export async function verifyAction(
  action: { id: string; watcher: string; key: string },
  finder: Finder,
  context: ApplyContext,
): Promise<VerifyResult & { reopened: boolean }> {
  const result = await verifyFinding(action, finder, context);
  await context.recordVerdict(action.id, result.verdict, result.evidence);
  let reopened = false;
  if (result.verdict === 'contradicted') {
    reopened = await context.reopen({ watcher: action.watcher, key: action.key });
    await context.recordFailure({
      ts: context.now,
      kind: 'failed',
      detail: `check contradicted: ${action.watcher} ${action.key}`,
    });
  }
  return { ...result, reopened };
}
