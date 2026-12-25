// Event hooks: match incoming events to standing watches, with dedupe
// and rate limits so a noisy source cannot flood the owner or the agent.
// Pure logic. Unknown event kinds match nothing (fail closed).

export interface HookWatch {
  id: string;
  eventKind: string;
  /** Optional substring the event summary must contain (case-insensitive). */
  contains?: string;
  enabled: boolean;
  dedupeWindowMs: number;
  maxPerHour: number;
}

export interface HookEvent {
  kind: string;
  summary: string;
  at: number;
  /** Stable source id for dedupe; events without one dedupe by summary. */
  sourceId?: string;
}

export interface HookFire {
  watchId: string;
  event: HookEvent;
}

export function matchWatches(watches: HookWatch[], event: HookEvent): HookWatch[] {
  if (!event.kind.trim()) return [];
  return watches.filter((w) => {
    if (!w.enabled || w.eventKind !== event.kind) return false;
    if (w.contains && !event.summary.toLowerCase().includes(w.contains.toLowerCase())) return false;
    return true;
  });
}

export class HookGate {
  private fired: { watchId: string; key: string; at: number }[] = [];

  /** Returns fires allowed now; suppressed duplicates/over-limit are dropped. */
  evaluate(watches: HookWatch[], event: HookEvent): HookFire[] {
    const out: HookFire[] = [];
    for (const watch of matchWatches(watches, event)) {
      const key = event.sourceId ?? event.summary.trim().toLowerCase();
      const duplicate = this.fired.some(
        (f) => f.watchId === watch.id && f.key === key && event.at - f.at < watch.dedupeWindowMs,
      );
      if (duplicate) continue;
      const lastHour = this.fired.filter(
        (f) => f.watchId === watch.id && event.at - f.at < 3_600_000,
      ).length;
      if (lastHour >= watch.maxPerHour) continue;
      this.fired.push({ watchId: watch.id, key, at: event.at });
      out.push({ watchId: watch.id, event });
    }
    // Bound memory: forget fires older than a day relative to this event.
    this.fired = this.fired.filter((f) => event.at - f.at < 86_400_000);
    return out;
  }
}
