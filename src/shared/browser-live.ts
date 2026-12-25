export const liveFrameKind = 1;
export const liveEventKind = 2;
const headerBytes = 5;
export const liveMessageMaxBytes = 8 * 1024 * 1024;

export const liveBrowserDefaults = {
  fps: 15,
  minFps: 15,
  maxFps: 30,
  quality: 45,
  maxWidth: 960,
  maxHeight: 1440,
  maxViewers: 3,
  heartbeatMs: 3000,
  stallMs: 8000,
  busyLoad: 0.9,
  busySamples: 3,
} as const;

export const livePacing = {
  activeMs: 3000,
  changingMs: 200,
  staticMs: 500,
  idleMs: 2000,
  idleAfterMs: 5000,
} as const;

export type LivePacing = Record<keyof typeof livePacing, number>;

export interface LivePoint {
  x: number;
  y: number;
}

/**
 * The element a step was aimed at, in the words the snapshot used. The live screen shows
 * this, so the person watching reads the same id the model acted on rather than a bare
 * pointer moving on pixels.
 */
export interface LiveTarget {
  ref: string;
  role: string;
  name: string;
}

export type LiveBrowserEvent =
  | { type: 'pointer' | 'click' | 'drag'; points: LivePoint[]; at: number; target?: LiveTarget }
  | { type: 'scroll'; direction: 'up' | 'down'; point?: LivePoint; at: number; target?: LiveTarget }
  | { type: 'typing'; point?: LivePoint; at: number; target?: LiveTarget }
  | { type: 'key'; key?: string; at: number; target?: LiveTarget }
  | { type: 'navigate'; at: number }
  | { type: 'paused'; reason: 'credentials' | 'closed' | 'busy'; at: number }
  | { type: 'alive'; at: number };

export interface LiveMessage {
  kind: number;
  payload: Uint8Array<ArrayBuffer>;
}

export function encodeLiveMessage(kind: number, payload: Uint8Array): Uint8Array {
  if (payload.length > liveMessageMaxBytes) throw new Error('The live browser message is too big.');
  const message = new Uint8Array(headerBytes + payload.length);
  message[0] = kind;
  new DataView(message.buffer).setUint32(1, payload.length);
  message.set(payload, headerBytes);
  return message;
}

export function encodeLiveEvent(event: LiveBrowserEvent): Uint8Array {
  return encodeLiveMessage(liveEventKind, new TextEncoder().encode(JSON.stringify(event)));
}

export class LiveMessageReader {
  private buffer: Uint8Array<ArrayBuffer> = new Uint8Array(0);

  push(chunk: Uint8Array): LiveMessage[] {
    const joined = new Uint8Array(this.buffer.length + chunk.length);
    joined.set(this.buffer);
    joined.set(chunk, this.buffer.length);
    const messages: LiveMessage[] = [];
    let offset = 0;
    while (joined.length - offset >= headerBytes) {
      const view = new DataView(joined.buffer, joined.byteOffset + offset, headerBytes);
      const kind = view.getUint8(0);
      const length = view.getUint32(1);
      if (length > liveMessageMaxBytes) throw new Error('The live browser stream is corrupt.');
      if (joined.length - offset - headerBytes < length) break;
      const start = offset + headerBytes;
      messages.push({ kind, payload: joined.slice(start, start + length) });
      offset = start + length;
    }
    this.buffer = joined.slice(offset);
    return messages;
  }
}

const clamp = (value: number) => Math.min(1, Math.max(0, value));
const finitePoint = (point: LivePoint | undefined) =>
  point && Number.isFinite(point.x) && Number.isFinite(point.y)
    ? { x: clamp(point.x), y: clamp(point.y) }
    : undefined;

const namedKeys = new Set([
  'Enter',
  'Tab',
  'Escape',
  'Backspace',
  'Delete',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'PageUp',
  'PageDown',
  'Home',
  'End',
  'Space',
]);
export function safeKeyName(key: string | undefined): string | undefined {
  return key && namedKeys.has(key) ? key : undefined;
}

export function liveEventFromAction(
  input: { action: string; direction?: 'up' | 'down'; key?: string },
  points: LivePoint[] | undefined,
  at = Date.now(),
  target?: LiveTarget,
): LiveBrowserEvent | undefined {
  const safe = (points ?? []).flatMap((point) => {
    const value = finitePoint(point);
    return value ? [value] : [];
  });
  const named = target ? { target } : {};
  switch (input.action) {
    case 'click':
    case 'check':
    case 'uncheck':
    case 'select':
      return safe.length ? { type: 'click', points: safe.slice(0, 1), at, ...named } : undefined;
    case 'hover':
      return safe.length ? { type: 'pointer', points: safe.slice(0, 1), at, ...named } : undefined;
    case 'drag':
      return safe.length ? { type: 'drag', points: safe.slice(0, 32), at, ...named } : undefined;
    case 'fill':
    case 'type':
      return { type: 'typing', ...(safe[0] ? { point: safe[0] } : {}), at, ...named };
    case 'press': {
      const key = safeKeyName(input.key);
      return { type: 'key', ...(key ? { key } : {}), at, ...named };
    }
    case 'scroll':
      return {
        type: 'scroll',
        direction: input.direction === 'up' ? 'up' : 'down',
        ...(safe[0] ? { point: safe[0] } : {}),
        at,
        ...named,
      };
    case 'open':
    case 'back':
    case 'forward':
    case 'reload':
      return { type: 'navigate', at };
    default:
      return undefined;
  }
}

export function liveFps(value: string | undefined): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return liveBrowserDefaults.fps;
  return Math.round(
    Math.min(liveBrowserDefaults.maxFps, Math.max(liveBrowserDefaults.minFps, parsed)),
  );
}
