/**
 * One model call at a time per owner.
 *
 * The free tier answers one request at a time. A recall call issued while the main request
 * is still in flight comes back "Your previous request is still running", the retry walks
 * the candidate list and the turn dies with no answer. Measured 2026-12-08 by the operator:
 * with a memory note present the recall and curator calls overlapped the turn (2,277 and
 * 12,114 char bodies), the turn died in a 429 storm; with the notes removed three turns
 * succeeded first try.
 *
 * The fix is ordering, not a gate: each call queues behind the previous call for the same
 * owner and the queue is released the moment that call settles. A call that had to wait is
 * logged with the time it waited, so the cost shows up in the log instead of being hidden.
 */
const tails = new Map<string, Promise<void>>();

export async function withProviderSlot<T>(
  ownerId: string,
  label: string,
  run: () => Promise<T>,
): Promise<T> {
  const started = Date.now();
  const previous = tails.get(ownerId) ?? Promise.resolve();
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const tail = previous.catch(() => undefined).then(() => held);
  tails.set(ownerId, tail);
  try {
    await previous.catch(() => undefined);
    const waitedMs = Date.now() - started;
    if (waitedMs >= 100) console.warn(JSON.stringify({ event: 'provider_call_queued', label, waitedMs }));
    return await run();
  } finally {
    release();
    if (tails.get(ownerId) === tail) tails.delete(ownerId);
  }
}
