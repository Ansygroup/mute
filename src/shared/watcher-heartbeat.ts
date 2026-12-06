export interface Heartbeat {
  at: number;
  pid: number;
  taskId?: string;
}

export type Liveness = 'alive' | 'late' | 'down';

export function readLiveness(
  heartbeat: Heartbeat | null,
  now: number,
  staleAfterMs: number,
): Liveness {
  if (!Number.isFinite(staleAfterMs) || staleAfterMs <= 0)
    throw new Error('The heartbeat must be expected more often than never.');
  if (!heartbeat) return 'down';
  const age = now - heartbeat.at;
  if (age < staleAfterMs) return 'alive';
  if (age < staleAfterMs * 2) return 'late';
  return 'down';
}

export function watcherAlert(
  heartbeat: Heartbeat | null,
  now: number,
  staleAfterMs: number,
): string | null {
  const liveness = readLiveness(heartbeat, now, staleAfterMs);
  if (liveness === 'alive') return null;
  if (!heartbeat) return 'Mute is not running: no heartbeat has been written yet.';
  const minutes = Math.max(1, Math.round((now - heartbeat.at) / 60_000));
  const state = liveness === 'late' ? 'is late' : 'has stopped';
  return `Mute ${state}: the last heartbeat was ${minutes} minutes ago.`;
}
