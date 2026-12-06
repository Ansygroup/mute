import { livePacing, type LivePacing } from '../../shared/browser-live.ts';

export interface StreamFrameMessage {
  type: 'frame';
  seq: number;
  data: string;
  metadata: { deviceWidth: number; deviceHeight: number; pageScaleFactor: number };
}

export interface LiveSocket {
  readonly readyState: number;
  send(data: string): void;
  close(): void;
  addEventListener(type: 'message', listener: (event: { data: unknown }) => void): void;
  addEventListener(type: 'close' | 'error', listener: () => void): void;
}

export function screencastSocket(
  start: (
    onFrame: (frame: Omit<StreamFrameMessage, 'type' | 'seq'> & { sessionId: number }) => void,
  ) => Promise<{ ack(sessionId: number): unknown; stop(): unknown }>,
  maxFps: number,
): LiveSocket {
  const listeners = {
    message: [] as ((event: { data: unknown }) => void)[],
    close: [] as (() => void)[],
  };
  const gap = 1000 / Math.max(1, maxFps);
  let cast: { ack(sessionId: number): unknown; stop(): unknown } | undefined;
  let last = 0;
  const socket = {
    readyState: 1,
    send(data: string) {
      const { seq } = JSON.parse(data) as { seq: number };
      setTimeout(
        () => {
          if (socket.readyState !== 1) return;
          last = Date.now();
          cast?.ack(seq);
        },
        Math.max(0, last + gap - Date.now()),
      );
    },
    close() {
      if (socket.readyState !== 1) return;
      socket.readyState = 3;
      cast?.stop();
    },
    addEventListener(
      type: 'message' | 'close' | 'error',
      listener: (event: { data: unknown }) => void,
    ) {
      if (type === 'message') listeners.message.push(listener);
      else listeners.close.push(() => listener({ data: undefined }));
    },
  };
  start((frame) => {
    if (socket.readyState !== 1) return;
    const data = JSON.stringify({
      type: 'frame',
      seq: frame.sessionId,
      data: frame.data,
      metadata: frame.metadata,
    });
    for (const listener of listeners.message) listener({ data });
  }).then(
    (started) => {
      cast = started;
      if (socket.readyState !== 1) started.stop();
    },
    () => {
      if (socket.readyState !== 1) return;
      socket.readyState = 3;
      for (const listener of listeners.close) listener();
    },
  );
  return socket;
}

export function createLivePacer(pacing: LivePacing = livePacing, start = Date.now()) {
  let acted = start;
  let still = start;
  let changing = true;
  return {
    activity(at = Date.now()) {
      acted = at;
      still = at;
      changing = true;
    },
    probed(changed: boolean, at = Date.now()) {
      if (changed) still = at;
      changing = changed;
    },
    streaming(at = Date.now()) {
      return at - acted < pacing.activeMs;
    },
    streamLeft(at = Date.now()) {
      return Math.max(0, acted + pacing.activeMs - at);
    },
    probeEvery(at = Date.now()) {
      if (changing) return pacing.changingMs;
      return at - still >= pacing.idleAfterMs ? pacing.idleMs : pacing.staticMs;
    },
  };
}

export async function* pacedFrames(options: {
  connect(): LiveSocket;
  signal: AbortSignal;
  adaptive: boolean;
  activity?: AsyncIterable<unknown>;
  beforeProbe?(): Promise<void>;
  probe?(): Promise<StreamFrameMessage | undefined>;
  parse(message: unknown): StreamFrameMessage | undefined;
  pacing?: LivePacing;
}): AsyncGenerator<{ frame: StreamFrameMessage; ack(): void }> {
  const pacing = options.pacing ?? livePacing;
  const pacer = createLivePacer(pacing);
  let socket: LiveSocket | undefined;
  let latest: StreamFrameMessage | undefined;
  let open = true;
  let failures = 0;
  let previous: string | undefined;
  let wake = () => {};
  const stop = () => {
    open = false;
    wake();
  };
  const connect = () => {
    const ws = options.connect();
    socket = ws;
    ws.addEventListener('message', (event) => {
      if (socket !== ws) return;
      try {
        const frame = options.parse(JSON.parse(String(event.data)));
        if (!frame) return;
        latest = frame;
        wake();
      } catch {
        return;
      }
    });
    const closed = () => {
      if (socket !== ws) return;
      socket = undefined;
      if (!options.adaptive) stop();
      else wake();
    };
    ws.addEventListener('close', closed);
    ws.addEventListener('error', closed);
  };
  const disconnect = () => {
    const ws = socket;
    socket = undefined;
    latest = undefined;
    ws?.close();
  };
  const sleep = (ms: number) =>
    new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, ms);
      wake = () => {
        clearTimeout(timer);
        resolve();
      };
    });
  const next = async (ms?: number) => {
    const deadline = ms === undefined ? undefined : Date.now() + ms;
    while (open) {
      const frame = latest;
      latest = undefined;
      if (frame) return frame;
      if (!socket && !options.adaptive) return undefined;
      if (deadline === undefined) await new Promise<void>((resolve) => (wake = resolve));
      else if (Date.now() >= deadline) return undefined;
      else await sleep(deadline - Date.now());
      if (options.adaptive && !socket) return undefined;
    }
    return undefined;
  };
  const ackFor =
    (frame: StreamFrameMessage, ws = socket) =>
    () => {
      if (ws && socket === ws && ws.readyState === 1)
        ws.send(JSON.stringify({ type: 'ack', seq: frame.seq }));
    };
  options.signal.addEventListener('abort', stop, { once: true });
  if (options.adaptive && options.activity)
    void (async () => {
      for await (const _ of options.activity!) {
        pacer.activity();
        wake();
      }
    })().catch(() => {});
  try {
    connect();
    while (open) {
      if (!options.adaptive || pacer.streaming()) {
        if (!socket) {
          if (++failures > 3) break;
          connect();
        }
        const frame = await next(options.adaptive ? Math.max(50, pacer.streamLeft()) : undefined);
        if (!frame) continue;
        failures = 0;
        previous = frame.data;
        yield { frame, ack: ackFor(frame) };
        continue;
      }
      if (socket) disconnect();
      await sleep(pacer.probeEvery());
      if (!open) break;
      if (pacer.streaming()) continue;
      await options.beforeProbe?.();
      let frame: StreamFrameMessage | undefined;
      if (options.probe) frame = await options.probe().catch(() => undefined);
      else {
        connect();
        frame = await next(1500);
        disconnect();
      }
      if (!frame) {
        if (++failures > 3) break;
        continue;
      }
      failures = 0;
      const changed = frame.data !== previous;
      previous = frame.data;
      pacer.probed(changed);
      if (changed) yield { frame, ack: () => {} };
    }
  } finally {
    options.signal.removeEventListener('abort', stop);
    open = false;
    disconnect();
  }
}
