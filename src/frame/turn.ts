/* What the frame knows about the turn in flight.

   The seam's one read carries the thread's turns, so the bar can say what Mute is
   doing without asking again: a turn that is queued or running is work happening now,
   and it is the only thing a stop can stop. A turn that is waiting for the owner is
   not work: it is waiting on him, and it is answered by talking, not by stopping. */

export type TurnInFlight = { id: string; status: 'queued' | 'running' };

function statusOf(value: unknown): string {
  return value && typeof value === 'object'
    ? String((value as Record<string, unknown>).status ?? '')
    : '';
}

/**
 * The turn that is being worked on right now, if there is one.
 *
 * The newest one wins: the read returns turns newest first, and a thread has at most
 * one being worked on at a time.
 */
export function turnInFlight(turns: unknown): TurnInFlight | null {
  if (!Array.isArray(turns)) return null;
  for (const value of turns) {
    const status = statusOf(value);
    if (status !== 'queued' && status !== 'running') continue;
    const raw = value && typeof value === 'object' ? (value as Record<string, unknown>).id : '';
    const id = typeof raw === 'string' ? raw : '';
    if (!id) continue;
    return { id, status };
  }
  return null;
}
