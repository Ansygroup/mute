// Goals: durable outcomes with milestones. Pure logic, no I/O.
// A goal completes only with evidence and every milestone done; progress
// notes alone never complete it. Stalled goals surface, never auto-close.

export type GoalStatus = 'active' | 'paused' | 'completed' | 'dropped';

export interface Milestone {
  id: string;
  title: string;
  done: boolean;
  evidence: string | null;
}

export interface Goal {
  id: string;
  title: string;
  status: GoalStatus;
  milestones: Milestone[];
  createdAt: number;
  updatedAt: number;
  lastProgressAt: number;
  completion: { at: number; evidence: string } | null;
}

function req(value: string, name: string): string {
  const v = value.trim();
  if (!v) throw new Error(`${name} is required`);
  return v;
}

export function createGoal(
  input: { id: string; title: string; milestones?: { id: string; title: string }[] },
  now: number,
): Goal {
  const seen = new Set<string>();
  const milestones = (input.milestones ?? []).map((m) => {
    const id = req(m.id, 'milestone id');
    if (seen.has(id)) throw new Error(`duplicate milestone id: ${id}`);
    seen.add(id);
    return { id, title: req(m.title, 'milestone title'), done: false, evidence: null };
  });
  return {
    id: req(input.id, 'goal id'),
    title: req(input.title, 'goal title'),
    status: 'active',
    milestones,
    createdAt: now,
    updatedAt: now,
    lastProgressAt: now,
    completion: null,
  };
}

export function completeMilestone(
  goal: Goal,
  milestoneId: string,
  evidence: string,
  now: number,
): Goal {
  if (goal.status !== 'active') throw new Error(`goal is ${goal.status}`);
  const ev = req(evidence, 'milestone evidence');
  let found = false;
  const milestones = goal.milestones.map((m) => {
    if (m.id !== milestoneId) return m;
    found = true;
    return { ...m, done: true, evidence: ev };
  });
  if (!found) throw new Error(`unknown milestone: ${milestoneId}`);
  return { ...goal, milestones, updatedAt: now, lastProgressAt: now };
}

export function goalProgress(goal: Goal): { done: number; total: number; percent: number | null } {
  const total = goal.milestones.length;
  const done = goal.milestones.filter((m) => m.done).length;
  // No milestones means progress is unknown, not 0% or 100%.
  return { done, total, percent: total === 0 ? null : Math.round((done / total) * 100) };
}

export function nextMilestone(goal: Goal): Milestone | null {
  return goal.milestones.find((m) => !m.done) ?? null;
}

export function completeGoal(goal: Goal, evidence: string, now: number): Goal {
  if (goal.status === 'completed') throw new Error('goal already completed');
  const open = goal.milestones.filter((m) => !m.done);
  if (open.length > 0) {
    throw new Error(`goal has ${open.length} open milestone(s): ${open.map((m) => m.id).join(', ')}`);
  }
  return {
    ...goal,
    status: 'completed',
    updatedAt: now,
    lastProgressAt: now,
    completion: { at: now, evidence: req(evidence, 'completion evidence') },
  };
}

export function setGoalStatus(goal: Goal, status: 'active' | 'paused' | 'dropped', now: number): Goal {
  if (goal.status === 'completed') throw new Error('completed goal cannot change status');
  return { ...goal, status, updatedAt: now };
}

export function stalledGoals(goals: Goal[], now: number, stallMs: number): Goal[] {
  if (!(stallMs > 0)) throw new Error('stallMs must be positive');
  return goals
    .filter((g) => g.status === 'active' && now - g.lastProgressAt >= stallMs)
    .sort((a, b) => a.lastProgressAt - b.lastProgressAt);
}
