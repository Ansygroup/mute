import type { LiveBrowserEvent } from '../../shared/browser-live.ts';

export function createLiveActivity(limit = 32) {
  const listeners = new Map<string, Set<(event: LiveBrowserEvent) => void>>();
  return {
    watching(id: string) {
      return (listeners.get(id)?.size ?? 0) > 0;
    },
    publish(id: string, event: LiveBrowserEvent) {
      for (const listener of listeners.get(id) ?? []) listener(event);
    },
    async *subscribe(id: string, signal: AbortSignal): AsyncGenerator<LiveBrowserEvent> {
      const queue: LiveBrowserEvent[] = [];
      let wake = () => {};
      const listener = (event: LiveBrowserEvent) => {
        queue.push(event);
        if (queue.length > limit) queue.shift();
        wake();
      };
      const stop = () => wake();
      const set = listeners.get(id) ?? new Set();
      listeners.set(id, set.add(listener));
      signal.addEventListener('abort', stop, { once: true });
      try {
        while (!signal.aborted) {
          const event = queue.shift();
          if (event) yield event;
          else await new Promise<void>((resolve) => (wake = resolve));
        }
      } finally {
        signal.removeEventListener('abort', stop);
        set.delete(listener);
        if (!set.size) listeners.delete(id);
      }
    },
  };
}
