// Which packaged Windows build a promotion is allowed to rest on.
//
// The rule is one sentence: a release is promoted only on a `windows-build` run that concluded
// `success` on the exact commit being released, and the promotion names that run. Everything else
// refuses, including absence - a tag cut from a commit nobody built never gets promoted.
//
// It is a pure function over the runs payload rather than a call inside the publish path so the
// three answers can be asserted without stubbing the API: a list holding only other commits' runs,
// a list holding a failure for this commit, and a list holding a success.

/**
 * @param {{ runs?: { workflow_runs?: unknown[] } | null, commit: string }} input
 * @returns {{ ok: true, run: Record<string, unknown> } | { ok: false, reason: string, seen: string[] }}
 */
export function promotedBuildFor({ runs, commit }) {
  const all = Array.isArray(runs?.workflow_runs) ? runs.workflow_runs : [];
  const onCommit = all.filter((run) => run?.head_sha === commit);
  const green = onCommit.filter((run) => run?.conclusion === 'success');
  const seen = onCommit.map((run) => `${String(run?.id)}:${String(run?.conclusion)}`);
  if (green.length === 0)
    return {
      ok: false,
      seen,
      reason:
        onCommit.length === 0
          ? `No packaged Windows build ran on ${commit}. A release whose installer nobody built is not this code.`
          : `No packaged Windows build ran green on ${commit}: ${seen.join(', ')}. A failed run leaves the same assets behind as a green one, so the asset list is not proof.`,
    };
  const run = [...green].sort((left, right) =>
    String(right?.created_at ?? '').localeCompare(String(left?.created_at ?? '')),
  )[0];
  return { ok: true, run };
}
