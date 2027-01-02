/*
 * A promise that cannot outlive its budget.
 *
 * Both of the app's stores serialize their work through one promise: a read queues behind the write
 * before it. That is the right shape until one operation never settles - a disk that stops
 * answering, a keychain that never replies, a request the engine never answers - and then every
 * later call queues behind it forever. The symptom is a settings screen that stops answering after
 * one bad write, and in the desktop harness it is a launch that never finishes.
 *
 * The overrunning operation is reported to its own caller and the queue is released either way. It
 * is not silently retried and it is not allowed to succeed: a write that did not finish did not
 * happen, and saying so is the only honest answer.
 */

/**
 * How long one queued operation may hold its queue before it is reported and released.
 *
 * Ten seconds, because of what it bounds: a keychain reply and a small JSON write. A slow disk on a
 * real machine has to be able to take a couple of seconds without becoming a spurious failure, and
 * a person waiting on a settings toggle should not wait longer than this before being told. It is
 * generous on purpose; the cost of too small is a lie about a write that would have landed.
 */
export const operationTimeoutMs = 10_000;

export function bounded(promise, timeoutMs, message) {
  if (!(timeoutMs > 0)) return promise;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), timeoutMs);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

/*
 * The other half of the budget.
 *
 * Releasing a queue on a timer leaves the operation underneath still running, so it can finish
 * after a newer operation has already landed and rename its older state over the newer one. The
 * budget alone therefore trades a hang for silent data loss. This keeps the order: every operation
 * takes a ticket, and a write may only rename itself into place if no newer ticket has landed.
 * A stale write throws instead of writing, so its caller hears the truth - it did not save.
 */
export function writeOrder() {
  let issued = 0;
  let landed = 0;
  return {
    ticket: () => ++issued,
    /** Call immediately before the rename. Throws when a newer write already landed. */
    claim(ticket) {
      if (ticket <= landed)
        throw new Error('A newer change has already been saved, so this one was not.');
    },
    /** Call after a successful rename. */
    settle(ticket) {
      landed = Math.max(landed, ticket);
    },
  };
}
