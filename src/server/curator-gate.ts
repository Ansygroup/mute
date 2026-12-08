import type { MemoryCurator } from '../ports/memory-curator.ts';

/**
 * Keeps a background curator's model call behind the owner's turn instead of beside it.
 *
 * Measured 2026-12-08 on a provider that answers one request at a time per IP: with any
 * memory note stored, every turn started the curator's own model calls (2,277 and 12,114
 * characters) alongside the main call. All of them raced, all were refused with 429 "your
 * previous request is still running", the retries exhausted and the turn died. Deleting
 * the notes made the next three turns succeed first try.
 *
 * The gate only decides when a background call may reach the provider, never whether
 * memory may learn: the work is delayed, not dropped. An explicit owner request is left
 * alone, because the owner is waiting on that answer, not on a background pass.
 */
export interface CuratorGateOptions {
  /** Whether the owner has a turn running right now. */
  turnRunning: () => Promise<boolean>;
  /** Longest a background call waits before it goes anyway. Never unbounded. */
  waitMs?: number;
  pollMs?: number;
  sleep?: (ms: number) => Promise<void>;
  log?: (line: string) => void;
}

export function behindOwnerTurn<T extends MemoryCurator>(
  curator: T,
  options: CuratorGateOptions,
): T {
  const waitMs = options.waitMs ?? 120_000;
  const pollMs = options.pollMs ?? 250;
  const maxPolls = Math.max(1, Math.ceil(waitMs / pollMs));
  const sleep = options.sleep ?? ((ms: number) => new Promise((done) => setTimeout(done, ms)));
  const log = options.log ?? ((line: string) => console.log(line));

  const waitForIdle = async () => {
    const started = Date.now();
    let polls = 0;
    for (;;) {
      if (!(await options.turnRunning().catch(() => false)))
        return { polls, waitedMs: Date.now() - started };
      if (Date.now() - started >= waitMs || polls >= maxPolls) {
        const waitedMs = Date.now() - started;
        log(JSON.stringify({ event: 'curator_gate_expired', waitedMs, waitMs, polls }));
        return { polls, waitedMs };
      }
      polls += 1;
      await sleep(pollMs);
    }
  };

  const gated = Object.create(curator) as T;
  gated.curate = (async (...args: Parameters<MemoryCurator['curate']>) => {
    const [request] = args;
    if (request.automatic) {
      const waited = await waitForIdle();
      if (waited.polls)
        log(
          JSON.stringify({
            event: 'curator_waited_for_turn',
            polls: waited.polls,
            waitedMs: waited.waitedMs,
            task: request.task,
          }),
        );
    }
    return curator.curate(...args);
  }) as MemoryCurator['curate'];
  return gated;
}
