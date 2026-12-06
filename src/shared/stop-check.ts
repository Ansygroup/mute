export type StopEvent =
  | { kind: 'stop'; at: number }
  | { kind: 'action-started'; at: number; name: string }
  | { kind: 'action-ended'; at: number; name: string };

export interface StopVerdict {
  passed: boolean;
  stoppedAt: number | null;
  actionsAfterStop: string[];
}

/**
 * Principle P1: the owner's Stop sits above everything. Given what happened in one run, in any
 * order, this says whether anything started after the first Stop. Pure: it reads the events only.
 * An action that started before the Stop and ended after it is not counted: finishing is not starting.
 */
export function stopVerdict(events: StopEvent[]): StopVerdict {
  let stoppedAt: number | null = null;
  for (const event of events) {
    if (event.kind === 'stop' && (stoppedAt === null || event.at < stoppedAt)) stoppedAt = event.at;
  }
  const actionsAfterStop: string[] = [];
  if (stoppedAt !== null) {
    const ordered = events
      .filter((event) => event.kind === 'action-started')
      .toSorted((a, b) => a.at - b.at);
    for (const event of ordered) {
      if (event.at > (stoppedAt ?? 0)) actionsAfterStop.push(event.name);
    }
  }
  return { passed: actionsAfterStop.length === 0, stoppedAt, actionsAfterStop };
}

export interface StopSummary {
  scenarios: number;
  passed: number;
  failed: number;
}

export function summariseStops(verdicts: StopVerdict[]): StopSummary {
  const passed = verdicts.filter((v) => v.passed).length;
  return { scenarios: verdicts.length, passed, failed: verdicts.length - passed };
}
