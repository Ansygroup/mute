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
 * The ceiling a host's interval may reach when it refuses requests.
 *
 * Measured 2026-12-09 against text.pollinations.ai: a 200, a 3,000 and a 12,000 character request
 * all answered 402 FREE_LIMIT "Free limit reached: 1 reply every 45 seconds per IP", so the clock
 * is real when the host says so. Waiting 45 seconds before every request, to protect against a
 * refusal that has not happened, makes a working product feel slow: the first reply of a turn took
 * 88,557 ms for that reason and 3,960 ms with the wait at 1,500 ms. The wait therefore starts at
 * the short interval, grows only when the host refuses, and falls back on the next success.
 */
export const soleProviderIntervalMs = 45_000;

/** The interval to keep between calls: the short gap, whether or not another provider exists. */
export function paceInterval(_hasAlternative: boolean): number {
  return minimumProviderIntervalMs;
}

/** The interval each host is currently on, so a refusal is remembered across requests. */
export const paceBackoffMs = new Map<string, number>();

/** The interval to keep for this host: the short gap until it refuses, then what it grew to. */
export function paceIntervalFor(provider: string, hasAlternative = false): number {
  const grown = paceBackoffMs.get(provider);
  return grown !== undefined && grown > minimumProviderIntervalMs
    ? grown
    : paceInterval(hasAlternative);
}

/**
 * Records what the host answered: a refusal doubles the gap up to the ceiling, a success puts it
 * back to the short one. Only 429 and 403 count as a refusal; anything else is not the host asking
 * for space.
 */
export function notePaceResult(provider: string, status: number | 'ok'): void {
  if (status === 'ok') {
    paceBackoffMs.delete(provider);
    return;
  }
  if (status !== 429 && status !== 403) return;
  const current = paceBackoffMs.get(provider) ?? minimumProviderIntervalMs;
  paceBackoffMs.set(provider, Math.min(current * 2, soleProviderIntervalMs));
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
