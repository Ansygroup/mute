// The four marks a turn carries, and the arithmetic the timings route and the
// Probe share. Received, started, first token, first send and complete are the
// Only inputs: nothing here measures anything by itself.

export interface TurnTimingRow {
  id: string;
  source: string;
  channel: string;
  status: string;
  received_at: Date | string;
  started_at: Date | string | null;
  first_token_at: Date | string | null;
  first_send_at: Date | string | null;
  complete_at: Date | string | null;
  first_output_at?: Date | string | null;
}

export interface Latency {
  n: number;
  p50: number | null;
  p95: number | null;
  max: number | null;
}

export const emptyLatency: Latency = { n: 0, p50: null, p95: null, max: null };

export function msBetween(from: Date | string | null, to: Date | string | null): number | null {
  if (!from || !to) return null;
  const start = new Date(from).getTime();
  const end = new Date(to).getTime();
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return null;
  return end - start;
}

export function percentile(values: readonly number[], p: number): number | null {
  if (!Number.isFinite(p) || p <= 0 || p > 100)
    throw new Error('A percentile must be above 0 and at most 100.');
  if (!values.length) return null;
  const sorted = [...values].sort((left, right) => left - right);
  const rank = Math.ceil((p / 100) * sorted.length) - 1;
  return sorted[Math.min(sorted.length - 1, Math.max(0, rank))]!;
}

export function latency(values: readonly number[]): Latency {
  if (!values.length) return emptyLatency;
  return {
    n: values.length,
    p50: percentile(values, 50),
    p95: percentile(values, 95),
    max: Math.max(...values),
  };
}

// The mark that matters for a person waiting is the first thing they can read:
// The first outbound message. The first token is kept separately because a slow
// First token and a slow send are different problems.
export function turnTimings(rows: readonly TurnTimingRow[]) {
  const queue: number[] = [];
  const firstToken: number[] = [];
  const firstSend: number[] = [];
  const firstOutput: number[] = [];
  const complete: number[] = [];
  let started = 0;
  for (const row of rows) {
    const received = row.received_at;
    const waited = msBetween(received, row.started_at);
    if (waited !== null) queue.push(waited);
    const token = msBetween(received, row.first_token_at);
    if (token !== null) firstToken.push(token);
    const send = msBetween(received, row.first_send_at);
    if (send !== null) firstSend.push(send);
    const output = msBetween(received, row.first_output_at ?? null);
    if (output !== null) firstOutput.push(output);
    // A turn that never started was folded into another turn before it did any work
    // Of its own, so it has no completion to measure and is left out of this series.
    if (waited === null) continue;
    started++;
    const done = msBetween(received, row.complete_at);
    if (done !== null) complete.push(done);
  }
  return {
    turns: rows.length,
    started,
    queue: latency(queue),
    firstToken: latency(firstToken),
    firstSend: latency(firstSend),
    firstOutput: latency(firstOutput),
    complete: latency(complete),
  };
}
