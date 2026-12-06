export type WorkKind = 'owner' | 'scheduled' | 'background';

/** Owner first, then scheduled work, then background work. */
const PRIORITY: readonly WorkKind[] = ['owner', 'scheduled', 'background'];

/**
 * Queue item R8: one model slot stays free for the owner's direct chat. While the owner holds no
 * slot, other work may fill every slot but one. The owner is admitted whenever a slot is free.
 */
export function admit(active: readonly WorkKind[], capacity: number, incoming: WorkKind): boolean {
  if (!(capacity >= 1)) return false;
  if (incoming === 'owner') return active.length < capacity;
  const reserved = active.includes('owner') ? 0 : 1;
  return active.length + reserved < capacity;
}

/** The next waiting work to run: the highest priority kind, and the first of that kind in line. */
export function nextToRun(waiting: readonly WorkKind[]): WorkKind | undefined {
  return PRIORITY.find((kind) => waiting.includes(kind));
}

/**
 * Queue item R9: no kind of work waits forever. Background work that has waited past `starvationMs`
 * is served before newer work of a higher kind, so a busy day cannot starve it completely.
 */
export function starved<T extends { kind: WorkKind; waitedMs: number }>(
  waiting: readonly T[],
  starvationMs: number,
): T | undefined {
  if (!(starvationMs > 0)) return undefined;
  return waiting
    .filter((entry) => entry.kind !== 'owner' && entry.waitedMs >= starvationMs)
    .sort((left, right) => right.waitedMs - left.waitedMs)
    .at(0);
}
