/* The seam. One read, one stream, five writes, and nothing else talks to the
   server. A page imports these hooks; it may not open its own EventSource, poll,
   or invent an endpoint. If a page needs data the frame does not expose, the
   frame grows a field, not a second way in. */
import { createContext, useContext, useEffect, useRef, useState } from 'react';

export type ServerEvent =
  | { type: 'refresh' }
  | { type: 'activity'; items: unknown[] }
  | {
      type: 'delta';
      threadId: string;
      turnId: string;
      text: string;
      streamId: string;
      done: boolean;
    }
  | { type: 'trace'; turnId: string }
  | { type: 'ack'; threadId: string; turnId: string }
  | { type: 'trimmed'; threadId: string; turnId: string };

export type AppState = {
  threadId: string;
  messages: unknown[];
  turns: unknown[];
  activity: unknown[];
  verificationRequests: unknown[];
  configuration: Record<string, unknown>;
  [key: string]: unknown;
};

type Seam = {
  state: AppState | null;
  error: string | null;
  /** Screenshots the owner chose to attach, waiting for the next message he sends. */
  attached: string[];
  /** Take the screen the owner is looking at and keep it for the next message. */
  attachScreen: () => Promise<{ artifactId: string; name: string }>;
  /** Text arriving for the turn in flight, keyed by streamId. */
  streams: Record<string, string>;
  send: (text: string, options?: Record<string, unknown>) => Promise<void>;
  stop: () => Promise<void>;
  answerApproval: (approvalId: string, approved: boolean) => Promise<void>;
  choose: (interactionId: string, optionIds: string[]) => Promise<void>;
  reload: () => void;
};

/* Where the shell's events come from. The frame opens its own stream when it is given nothing,
   so it still runs on its own; a composition root that already has a stream to the same endpoint
   hands one in and the page holds one connection instead of two. */
export type EventsTransport = (handlers: {
  open(): void;
  error(): void;
  message(event: MessageEvent<string>): void;
}) => () => void;

export const SeamContext = createContext<Seam | null>(null);
export const useSeam = (): Seam => {
  const seam = useContext(SeamContext);
  if (!seam) throw new Error('A page must render inside <Shell>, which owns the seam.');
  return seam;
};

async function post(url: string, body?: unknown) {
  const response = await fetch(url, {
    method: 'POST',
    headers: body ? { 'content-type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!response.ok) {
    const detail = (await response.json().catch(() => ({}))) as { error?: string };
    throw new Error(detail.error ?? `Request failed: ${response.status}`);
  }
  return response.json();
}

export function useServer(transport?: EventsTransport): Seam {
  const [state, setState] = useState<AppState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [streams, setStreams] = useState<Record<string, string>>({});
  const [attached, setAttached] = useState<string[]>([]);
  const reading = useRef<Promise<void> | null>(null);

  // A drop is said while it is true and not after. Every way the connection can prove itself
  // again clears the sentence: a read that comes back, and the stream reopening. Without this
  // the frame kept "The connection to Mute dropped" on screen long after it had reconnected,
  // which is the same lie as a status that never came from a row.
  const connected = () => setError(null);

  const read = () => {
    // 'refresh' can arrive several times in a second. One read at a time, and
    // The newest request wins: the stream never queues reads.
    if (reading.current) return reading.current;
    reading.current = fetch('/api/state')
      .then((r) => r.json())
      .then((next: AppState) => {
        connected();
        setState(next);
      })
      .catch((cause: Error) => setError(cause.message))
      .finally(() => {
        reading.current = null;
      });
    return reading.current;
  };

  const handed = useRef(transport);
  handed.current = transport;

  useEffect(() => {
    void read();
    const receive = (message: MessageEvent<string>) => {
      const event = JSON.parse(message.data) as ServerEvent;
      if (event.type === 'refresh') void read();
      if (event.type === 'delta') {
        setStreams((current) => {
          const next = {
            ...current,
            [event.streamId]: (current[event.streamId] ?? '') + event.text,
          };
          if (event.done) delete next[event.streamId];
          return next;
        });
        if (event.done) void read();
      }
      if (event.type === 'trimmed') void read();
    };
    const dropped = () => setError('The connection to Mute dropped. It reconnects on its own.');
    if (handed.current)
      return handed.current({ open: connected, error: dropped, message: receive });
    const source = new EventSource('/api/events');
    source.onmessage = receive;
    source.onopen = connected;
    source.onerror = dropped;
    return () => source.close();
  }, []);

  return {
    state,
    error,
    streams,
    attached,
    reload: () => void read(),
    // A screenshot the owner kept rides on the next message and on no other: the choice is
    // attach to the message, so it is spent by the send that carries it.
    attachScreen: async () => {
      const taken = (await post('/api/browser/screenshot')) as { artifactId: string; name: string };
      setAttached((current) => [...current, taken.artifactId]);
      return taken;
    },
    send: async (text, options) => {
      const extra = (options?.attachmentIds as string[] | undefined) ?? [];
      const attachmentIds = [...attached, ...extra];
      await post('/api/messages', {
        text,
        ...options,
        ...(attachmentIds.length ? { attachmentIds } : {}),
      });
      if (attached.length) setAttached([]);
    },
    stop: async () => {
      await post('/api/thread/stop');
    },
    answerApproval: async (approvalId, approved) => {
      await post('/api/messages', {
        text: approved ? 'yes' : 'no',
        approvalAnswer: { approvalId, approved },
      });
    },
    choose: async (interactionId, optionIds) => {
      await post(`/api/interactions/${interactionId}/select`, { optionIds });
    },
  };
}
