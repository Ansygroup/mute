/**
 * The bounds a run stays inside, in one place.
 *
 * Settings shows these numbers and the dispatcher enforces them, so they live here rather than in
 * the server alone: a page that states a limit the server does not apply is worse than no page.
 * `src/server/orchestrator/limits.ts` reads them and keeps the reasons next to the enforcement.
 */
export const agentLimits = {
  /** Parts of one request that run at the same time, on this deployment's single core. */
  parallelParts: 3,
  /** What one run may spend before it stops starting new parts. */
  runTokens: 120_000,
  /** Tool steps one delegated part may take. */
  partSteps: 6,
  /** Wall time one delegated part may take. */
  partSeconds: 45,
  /** Live browser sessions the whole app holds at once. */
  browserSessions: 2,
} as const;
