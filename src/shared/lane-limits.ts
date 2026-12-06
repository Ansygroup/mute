export type Lane = 'owner' | 'scheduled' | 'background';

export interface LaneLimits {
  owner: number;
  scheduled: number;
  background: number;
}

export interface LaneRequest {
  owner?: number;
  scheduled?: number;
  background?: number;
}

export interface QueueState {
  lane: Lane;
  waiting: number;
  oldestWaitMs: number;
}

export const ownerSlot = 1;
export const starvationAfterMs = 15 * 60 * 1000;

export function laneLimits(requested: LaneRequest, ceiling: number): LaneLimits {
  if (!Number.isInteger(ceiling) || ceiling < ownerSlot)
    throw new Error('The ceiling must be a whole number that leaves room for the owner slot.');
  const owner = Math.max(ownerSlot, Math.floor(requested.owner ?? ownerSlot));
  const scheduled = Math.max(0, Math.floor(requested.scheduled ?? 0));
  const background = Math.max(0, Math.floor(requested.background ?? 0));
  let spare = ceiling - owner;
  const keptScheduled = Math.min(scheduled, spare);
  spare -= keptScheduled;
  return { owner, scheduled: keptScheduled, background: Math.min(background, spare) };
}

export function canStart(lane: Lane, running: number, limits: LaneLimits): boolean {
  if (!Number.isInteger(running) || running < 0)
    throw new Error('The running count must be a whole number of tasks.');
  return running < limits[lane];
}

export function nextLane(queues: QueueState[]): Lane | null {
  const ready = queues.filter((queue) => queue.waiting > 0);
  if (ready.length === 0) return null;
  const starving = ready
    .filter((queue) => queue.oldestWaitMs >= starvationAfterMs)
    .sort((left, right) => right.oldestWaitMs - left.oldestWaitMs);
  if (starving.length > 0) return starving[0]!.lane;
  for (const lane of ['owner', 'scheduled', 'background'] as const) {
    if (ready.some((queue) => queue.lane === lane)) return lane;
  }
  return null;
}
