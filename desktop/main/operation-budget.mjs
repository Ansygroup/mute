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

/** How long one queued operation may hold its queue before it is reported and released. */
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
