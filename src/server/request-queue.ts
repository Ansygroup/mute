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

/**
 * The gap this app leaves between two calls to the same host when another provider can
 * take the request instead. It only keeps a burst off one address; when the host answers
 * 402 or 429 the router moves to the next provider rather than waiting out the window.
 */
export const minimumProviderIntervalMs = 1_500;

/**
 * The gap kept when no other provider can take the request.
 *
 * Measured 2026-12-09 against text.pollinations.ai: a 200, a 3,000 and a 12,000 character
 * request all answered 402 FREE_LIMIT "Free limit reached: 1 reply every 45 seconds per IP",
 * so the ceiling is the clock, not the size. With nowhere to fail over to, waiting is the
 * only way the second call of a turn can succeed at all.
 */
export const soleProviderIntervalMs = 45_000;

/** The interval to keep: short when another provider can serve, the host's own when none can. */
export function paceInterval(hasAlternative: boolean): number {
  return hasAlternative ? minimumProviderIntervalMs : soleProviderIntervalMs;
}

/** How long to wait before each retry: never sooner than the provider's own interval. */
/**
 * How long to wait before each retry of the same host after a 429.
 *
 * Kept short on purpose: a 429 is the signal the router uses to move to the next provider,
 * so waiting out the host's own window here only delays the call that would have worked.
 */
export const retryBackoffMs = [2_000, 5_000] as const;

/** How long a caller still has to wait before the host will answer it again. */
export function paceDelay(
  lastCallAt: number,
  now: number,
  interval = minimumProviderIntervalMs,
): number {
  if (!lastCallAt) return 0;
  return Math.max(0, interval - (now - lastCallAt));
}

/** Whether waiting for the host would take a turn past the time it may spend. */
export function turnWouldOverrun(
  startedAt: number,
  now: number,
  wait: number,
  budget = providerWaitLimitMs,
): boolean {
  return now + wait - startedAt > budget;
}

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
