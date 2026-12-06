export interface TrackedChild {
  pid: number;
  taskId: string;
}

export function childrenOf(tracked: TrackedChild[], taskId: string): number[] {
  return tracked
    .filter((child) => child.taskId === taskId)
    .map((child) => child.pid)
    .sort((left, right) => left - right);
}

export function survivors(
  tracked: TrackedChild[],
  alive: number[],
  endedTaskIds: string[],
): number[] {
  const ended = new Set(endedTaskIds);
  const live = new Set(alive);
  const found = new Set<number>();
  for (const child of tracked) {
    if (ended.has(child.taskId) && live.has(child.pid)) found.add(child.pid);
  }
  return [...found].sort((left, right) => left - right);
}
