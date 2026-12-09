/**
 * Keeps requests to a provider that answers one at a time in a single line.
 *
 * The anonymous tier of text.pollinations.ai refuses a second request while the first is
 * still running ("Your previous request is still running. The Classic API answers 1 request
 * at a time per ..."), which is a 429 even though nothing is wrong with the request itself.
 * A turn makes more than one call — the turn, a context summarisation, a memory recall — so
 * without a queue those calls cancel each other out.
 */
export const serialHosts: ReadonlySet<string> = new Set(['text.pollinations.ai']);

/** How long to wait before each retry: doubling from two seconds, and never past two minutes in all. */
export const retryBackoffMs = [2_000, 4_000, 8_000, 16_000, 30_000, 60_000] as const;

/** The longest a caller may wait for the line, and the longest a single request may hang. */
export const providerWaitLimitMs = 120_000;

/** A provider that never finishes the previous request: the caller should go elsewhere. */
export class ProviderBusy extends Error {
  constructor(
    readonly host: string,
    readonly waitedMs: number,
  ) {
    super(`${host} is still running the previous request after ${waitedMs}ms`);
    this.name = 'ProviderBusy';
  }
}

const chains = new Map<string, Promise<unknown>>();

/** Waits in milliseconds per host, so the cost of the queue is a number rather than a guess. */
export const queueWaits = new Map<string, { requests: number; waitedMs: number }>();

/**
 * Runs one request per host at a time, in arrival order. A host not in `serialHosts` runs
 * immediately, so this changes nothing for a provider that answers concurrently.
 */
export function serialized<T>(
  host: string,
  run: () => Promise<T>,
  limitMs = providerWaitLimitMs,
): Promise<T> {
  if (!serialHosts.has(host)) return run();
  const previous = chains.get(host) ?? Promise.resolve();
  const started = Date.now();
  const turn = previous.then(
    () => run(),
    () => run(),
  );
  let timer: ReturnType<typeof setTimeout> | undefined;
  const cap = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new ProviderBusy(host, Date.now() - started)), limitMs);
  });
  const next = Promise.race([turn, cap]).finally(() => {
    if (timer) clearTimeout(timer);
  });
  chains.set(
    host,
    next.then(
      () => undefined,
      () => undefined,
    ),
  );
  void next.then(
    () => {
      const waited = Date.now() - started;
      const tally = queueWaits.get(host) ?? { requests: 0, waitedMs: 0 };
      queueWaits.set(host, { requests: tally.requests + 1, waitedMs: tally.waitedMs + waited });
    },
    () => {
      const waited = Date.now() - started;
      const tally = queueWaits.get(host) ?? { requests: 0, waitedMs: 0 };
      queueWaits.set(host, { requests: tally.requests + 1, waitedMs: tally.waitedMs + waited });
    },
  );
  return next;
}
