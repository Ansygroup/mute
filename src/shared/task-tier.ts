export type TaskTier = 'T1' | 'T2' | 'T3';

export type TaskKind =
  | 'planning'
  | 'building'
  | 'review'
  | 'money'
  | 'private-data'
  | 'external-effect'
  | 'ordinary'
  | 'formatting'
  | 'extraction'
  | 'reminder'
  | 'public-summary';

export type TaskSensitivity = 'public' | 'internal' | 'private';

export interface TaskShape {
  kind: TaskKind;
  sensitivity: TaskSensitivity;
}

const strongKinds: ReadonlySet<TaskKind> = new Set<TaskKind>([
  'planning',
  'building',
  'review',
  'money',
  'private-data',
  'external-effect',
]);

const cheapKinds: ReadonlySet<TaskKind> = new Set<TaskKind>([
  'formatting',
  'extraction',
  'reminder',
  'public-summary',
]);

export const maxTierEscalations = 2;

export function tierFor(task: TaskShape): TaskTier {
  if (strongKinds.has(task.kind)) return 'T1';
  if (cheapKinds.has(task.kind) && task.sensitivity === 'public') return 'T3';
  return 'T2';
}

export function escalateTier(tier: TaskTier, escalations: number): TaskTier | null {
  if (!Number.isInteger(escalations) || escalations < 0)
    throw new Error('The escalation count must be a whole number of tries.');
  if (escalations >= maxTierEscalations) return null;
  if (tier === 'T3') return 'T2';
  if (tier === 'T2') return 'T1';
  return null;
}

export function tierAllowsFreeProvider(tier: TaskTier, sensitivity: TaskSensitivity): boolean {
  return sensitivity === 'public' && tier !== 'T1';
}
