type Waiter = { resolve(): void; reject(error: Error): void };

export type ComputerUpdate =
  | { ready: true }
  /** Not ready yet, and not broken: the private computer is still arriving. The message is what a
   *  person is told, in the product's own words, so the answer is a sentence rather than a wait. */
  | { pending: { message: string } }
  | { error: { code?: string; message: string } };

export function createComputerReadiness() {
  let state: ComputerUpdate | undefined;
  const waiters = new Set<Waiter>();
  const failure = (error: { code?: string; message: string }) =>
    Object.assign(new Error(`Mute’s private computer is unavailable. ${error.message}`), {
      code: error.code,
    });
  // A computer that is still downloading is not a failure and must not become a wait: a request
  // that arrives during it is answered with the sentence, and the queue is the request being
  // taken again once the computer lands.
  const pending = (next: { message: string }) =>
    Object.assign(new Error(next.message), { code: 'NOD_COMPUTER_PENDING' });
  return {
    available: () => Boolean(state && 'ready' in state),
    /** What the engine was last told: `undefined` before anything arrives, then one of the three. */
    state: () => state,
    update(next: ComputerUpdate) {
      state = next;
      for (const waiter of [...waiters]) {
        waiters.delete(waiter);
        if ('error' in next) waiter.reject(failure(next.error));
        // A waiter that arrives before the download starts keeps waiting through it: it was
        // already queued, and the queue is what `pending` promises.
        else if ('pending' in next) waiters.add(waiter);
        else waiter.resolve();
      }
    },
    ready(signal?: AbortSignal): Promise<void> {
      if (signal?.aborted) return Promise.reject(signal.reason);
      if (state && 'ready' in state) return Promise.resolve();
      if (state && 'pending' in state) return Promise.reject(pending(state.pending));
      if (state && 'error' in state) return Promise.reject(failure(state.error));
      return new Promise<void>((resolve, reject) => {
        const abort = () => {
          waiters.delete(waiter);
          reject(signal!.reason);
        };
        const waiter: Waiter = {
          resolve: () => {
            signal?.removeEventListener('abort', abort);
            resolve();
          },
          reject: (error) => {
            signal?.removeEventListener('abort', abort);
            reject(error);
          },
        };
        signal?.addEventListener('abort', abort, { once: true });
        waiters.add(waiter);
      });
    },
  };
}
