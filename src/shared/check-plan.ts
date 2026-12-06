export interface CheckAttempt {
  /** The version each source had when the last check ran, keyed by source id. */
  versions: Record<string, string>;
  /** When that check ran, in milliseconds. */
  at: number;
}

export type CheckPlan =
  | { check: true; sources: string[]; why: 'never-checked' | 'changed' | 'too-old' }
  | { check: false };

/**
 * Queue item K8, first half: one model call covers every source that needs a check. A source that
 * disappeared from `current` is not visible here, so pass the full set this run knows about.
 */
export function planChecks(
  previous: CheckAttempt | undefined,
  current: Record<string, string>,
  now: number,
  maxAgeMs: number,
): CheckPlan {
  const ids = Object.keys(current).sort();
  if (ids.length === 0) return { check: false };
  if (!previous) return { check: true, sources: ids, why: 'never-checked' };
  const changed = ids.filter((id) => previous.versions[id] !== current[id]);
  if (changed.length > 0) return { check: true, sources: changed, why: 'changed' };
  if (!(maxAgeMs >= 0) || now - previous.at > maxAgeMs)
    return { check: true, sources: ids, why: 'too-old' };
  return { check: false };
}

/** The versions to remember for the next run. Sorted, and the last entry wins for a repeated id. */
export function stampSources(
  sources: Array<{ id: string; version: string }>,
): Record<string, string> {
  const stamped: Record<string, string> = {};
  const ordered = [...sources].sort((left, right) =>
    left.id < right.id ? -1 : left.id > right.id ? 1 : 0,
  );
  for (const source of ordered) stamped[source.id] = source.version;
  return stamped;
}
