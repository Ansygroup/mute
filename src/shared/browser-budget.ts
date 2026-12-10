// One budget for live browser sessions.
// The lane ceiling and the browser's own eviction both read this.
// A lane can never promise more parallel browsers than the browser will hold.
// The browser can never hold more than the lane allows.
export function browserSessionBudget(
  env: Record<string, string | undefined> = process.env,
): number {
  // NOD_LANE_BROWSER_SLOTS is the name older deployments set.
  // It still counts, so an upgrade does not silently change how many browsers an instance runs.
  const raw = env.NOD_BROWSER_MAX_LIVE_SESSIONS ?? env.NOD_LANE_BROWSER_SLOTS;
  if (raw === undefined || raw.trim() === '') return 2;
  const budget = Number(raw);
  if (!Number.isSafeInteger(budget) || budget < 1)
    throw new Error('NOD_BROWSER_MAX_LIVE_SESSIONS must be a positive whole number.');
  return budget;
}
