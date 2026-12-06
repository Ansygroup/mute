export type Tier = 'strong' | 'cheap' | 'free';
export type Role = 'planner' | 'executor' | 'reviewer';

export interface TaskFacts {
  /** Small and well described: a ticket whose acceptance criteria a machine can check. */
  small: boolean;
  /** The task touches private data, money or critical code. */
  sensitive: boolean;
}

export type RouteDecision = {
  tier: Tier;
  why:
    | 'plans-and-reviews-need-the-strong-model'
    | 'never-free'
    | 'small-task-on-a-free-tier'
    | 'not-small-enough';
};

/**
 * Queue item K3: the strong model plans and reviews, and a small ticket runs on a cheaper tier.
 * Private data, money and critical code are never handed to a free model, so a sensitive task stops
 * at the cheap tier even when it is small.
 */
export function routeTask(role: Role, facts: TaskFacts): RouteDecision {
  if (role !== 'executor')
    return { tier: 'strong', why: 'plans-and-reviews-need-the-strong-model' };
  if (facts.sensitive) return { tier: 'cheap', why: 'never-free' };
  if (facts.small) return { tier: 'free', why: 'small-task-on-a-free-tier' };
  return { tier: 'strong', why: 'not-small-enough' };
}

export interface PlanStep {
  id: string;
  /** The acceptance criterion a machine checks. Empty means a person has to judge the step. */
  check: string;
}

/** The steps a machine cannot check, because the criterion is missing. */
export function stepsWithoutChecks(steps: PlanStep[]): string[] {
  return steps.filter((step) => step.check.trim() === '').map((step) => step.id);
}

/** A cheap executor runs a plan only when every step carries a check and there is at least one step. */
export function planIsRunnable(steps: PlanStep[]): boolean {
  return steps.length > 0 && stepsWithoutChecks(steps).length === 0;
}
