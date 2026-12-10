/**
 * Every time the workspace browser had to be restarted because it stopped answering.
 *
 * Measured 2026-12-10 on main: one CI run failed a live-view test with `browser_restarted` and
 * the detail "Failed to read: Resource temporarily unavailable (os error 11)", while the same
 * commit had passed the same job on its pull request. A restart is the repair for a browser that
 * stopped answering, so it is worth one retry; but a restart in ordinary use is a product fault,
 * not a flake, and this counter is what tells the two apart instead of letting a retry cover it.
 */
const counts = new Map<string, number>();

export function recordBrowserRestart(step: string): void {
  const count = (counts.get(step) ?? 0) + 1;
  counts.set(step, count);
  console.warn(`[browser] restarted at ${step}, ${count} time(s) in this process`);
}

/** A copy, so a reader cannot change the counts it is reporting. */
export function browserRestartStats(): Record<string, number> {
  return Object.fromEntries(counts);
}

export function resetBrowserRestartStats(): void {
  counts.clear();
}
