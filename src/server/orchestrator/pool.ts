export interface PoolStats {
  live: number;
  queued: number;
  maxLive: number;
}

export interface WorkerPool {
  run<T>(task: () => Promise<T>): Promise<T>;
  stats(): PoolStats;
}

/**
 * A hard cap on live workers. Anything over the cap waits in one queue and
 * starts in the order it arrived, so the cap is enforced rather than advised.
 */
export function createWorkerPool(maxLive: number): WorkerPool {
  if (!Number.isInteger(maxLive) || maxLive < 1)
    throw new Error('The worker cap must be a whole number of at least one.');
  let live = 0;
  const waiting: Array<() => void> = [];

  const start = <T>(task: () => Promise<T>): Promise<T> => {
    live++;
    return Promise.resolve()
      .then(task)
      .finally(() => {
        live--;
        const next = waiting.shift();
        if (next) next();
      });
  };

  return {
    run<T>(task: () => Promise<T>): Promise<T> {
      if (live < maxLive) return start(task);
      return new Promise<T>((resolve, reject) => {
        waiting.push(() => {
          start(task).then(resolve, reject);
        });
      });
    },
    stats: () => ({ live, queued: waiting.length, maxLive }),
  };
}
