import { useEffect, useRef, useState } from 'react';
import {
  LiveMessageReader,
  liveBrowserDefaults,
  liveEventKind,
  liveFrameKind,
  type LiveBrowserEvent,
  type LivePoint,
} from '../../shared/browser-live';
import liveStyles from './browser-live.css?inline';

type Mark = {
  id: number;
  kind: 'ripple' | 'scroll' | 'typing' | 'key';
  point: LivePoint;
  text?: string;
};

const glideMs = 220;
const ease = (value: number) => 1 - (1 - value) ** 3;

export function BrowserLive({
  browserId,
  onFail,
  onPaused,
}: {
  browserId: string;
  onFail(reason: string): void;
  onPaused(): void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const cursor = useRef<HTMLDivElement>(null);
  const [marks, setMarks] = useState<Mark[]>([]);
  const [status, setStatus] = useState('');
  const [started, setStarted] = useState(false);
  const [visible, setVisible] = useState(() => !document.hidden);
  const fail = useRef(onFail);
  const pause = useRef(onPaused);
  fail.current = onFail;
  pause.current = onPaused;
  useEffect(() => {
    const change = () => setVisible(!document.hidden);
    document.addEventListener('visibilitychange', change);
    return () => document.removeEventListener('visibilitychange', change);
  }, []);
  useEffect(() => {
    if (!visible) return;
    const controller = new AbortController();
    let heard = Date.now();
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    let position: LivePoint = { x: 0.5, y: 0.5 };
    let glide: { from: LivePoint; to: LivePoint; start: number } | undefined;
    let animation = 0;
    let markId = 0;
    let spoken = 0;
    let drawing = false;
    let pending: Uint8Array<ArrayBuffer> | undefined;
    const place = (point: LivePoint) => {
      position = point;
      const node = cursor.current;
      if (!node) return;
      node.style.left = `${point.x * 100}%`;
      node.style.top = `${point.y * 100}%`;
      node.hidden = false;
    };
    const step = (now: number) => {
      if (!glide) return;
      const progress = Math.min(1, (now - glide.start) / glideMs);
      const t = ease(progress);
      place({
        x: glide.from.x + (glide.to.x - glide.from.x) * t,
        y: glide.from.y + (glide.to.y - glide.from.y) * t,
      });
      if (progress < 1) animation = requestAnimationFrame(step);
      else glide = undefined;
    };
    const move = (to: LivePoint) => {
      cancelAnimationFrame(animation);
      if (reduced) return place(to);
      glide = { from: position, to, start: performance.now() };
      animation = requestAnimationFrame(step);
    };
    const mark = (kind: Mark['kind'], point: LivePoint, text?: string, delay = 0) => {
      if (reduced && kind === 'ripple') return;
      const id = ++markId;
      setTimeout(() => {
        if (controller.signal.aborted) return;
        setMarks((current) => [...current.slice(-5), { id, kind, point, text }]);
        setTimeout(() => setMarks((current) => current.filter((item) => item.id !== id)), 900);
      }, delay);
    };
    const say = (text: string) => {
      if (Date.now() - spoken < 1000) return;
      spoken = Date.now();
      setStatus(text);
    };
    const handle = (event: LiveBrowserEvent) => {
      const lead = reduced ? 0 : glideMs;
      switch (event.type) {
        case 'pointer':
        case 'click':
        case 'drag': {
          const [first, ...rest] = event.points;
          move(first);
          if (event.type === 'drag' && rest.length) setTimeout(() => move(rest.at(-1)!), lead);
          if (event.type === 'click') {
            mark('ripple', first, undefined, lead);
            say('Mute clicked.');
          }
          return;
        }
        case 'scroll':
          mark('scroll', event.point ?? position, event.direction === 'up' ? 'Up' : 'Down');
          say(`Mute scrolled ${event.direction}.`);
          return;
        case 'typing':
          if (event.point) move(event.point);
          mark('typing', event.point ?? position, 'Typing…', event.point ? lead : 0);
          say('Mute is typing.');
          return;
        case 'key':
          mark('key', position, event.key ?? 'Key');
          return;
        case 'navigate':
          say('Mute opened a page.');
          return;
        case 'paused':
          if (event.reason === 'credentials') pause.current();
          else if (event.reason === 'busy')
            fail.current('The browser is busy, so the live view stopped. Showing snapshots.');
          else fail.current('The live view closed.');
          return;
        case 'alive':
          return;
      }
    };
    const draw = async (bytes: Uint8Array<ArrayBuffer>) => {
      if (drawing) {
        pending = bytes;
        return;
      }
      drawing = true;
      try {
        for (
          let next: Uint8Array<ArrayBuffer> | undefined = bytes;
          next;
          next = pending, pending = undefined
        ) {
          const bitmap = await createImageBitmap(new Blob([next], { type: 'image/jpeg' }));
          const node = canvas.current;
          if (!node || controller.signal.aborted) return bitmap.close();
          if (node.width !== bitmap.width) node.width = bitmap.width;
          if (node.height !== bitmap.height) node.height = bitmap.height;
          node.getContext('2d')?.drawImage(bitmap, 0, 0);
          bitmap.close();
          setStarted(true);
        }
      } finally {
        drawing = false;
      }
    };
    void (async () => {
      try {
        const response = await fetch('/api/browser/live', {
          cache: 'no-store',
          credentials: 'same-origin',
          signal: controller.signal,
        });
        if (response.status === 423) return pause.current();
        if (!response.ok || !response.body)
          return fail.current('The live view is unavailable. Showing snapshots.');
        const reader = response.body.getReader();
        const messages = new LiveMessageReader();
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          heard = Date.now();
          for (const message of messages.push(value)) {
            if (message.kind === liveFrameKind) void draw(message.payload);
            else if (message.kind === liveEventKind)
              handle(JSON.parse(new TextDecoder().decode(message.payload)) as LiveBrowserEvent);
          }
        }
        if (!controller.signal.aborted) fail.current('The live view closed. Showing snapshots.');
      } catch {
        if (!controller.signal.aborted)
          fail.current('The live view lost its connection. Showing snapshots.');
      }
    })();
    const stalled = setInterval(() => {
      if (Date.now() - heard < liveBrowserDefaults.stallMs) return;
      controller.abort();
      fail.current('The live view stalled. Showing snapshots.');
    }, 1000);
    return () => {
      controller.abort();
      clearInterval(stalled);
      cancelAnimationFrame(animation);
    };
  }, [browserId, visible]);
  return (
    <div className="screen-live" data-started={started || undefined}>
      <style>{liveStyles}</style>
      <canvas ref={canvas} role="img" aria-label="Live browser screen" />
      <div className="live-cursor" ref={cursor} hidden aria-hidden="true">
        <svg viewBox="0 0 16 16" width="18" height="18">
          <path d="M2 1l11 7-5 1-2 5z" fill="currentColor" stroke="var(--background)" />
        </svg>
      </div>
      {marks.map((item) => (
        <div
          key={item.id}
          className={`live-mark live-${item.kind}`}
          aria-hidden="true"
          style={{ left: `${item.point.x * 100}%`, top: `${item.point.y * 100}%` }}
        >
          {item.text}
        </div>
      ))}
      <p className="sr-only" aria-live="polite">
        {status}
      </p>
    </div>
  );
}
