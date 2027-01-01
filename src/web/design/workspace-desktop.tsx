import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Task, TaskDetail } from '../../shared/contracts';
import { usePageData } from '../hooks/use-page-data';
import {
  blocksUsedBy,
  pinBox,
  type ClaimBlock,
  type ClaimSnapshot,
} from '../../shared/browser-claims.ts';
import { useBrowserState } from '../hooks/use-browser-state';
import { LiveMessageReader, liveEventKind } from '../../shared/browser-live';
import {
  addressOf,
  ageOf,
  openTasks,
  pageName,
  partsOf,
  pillFor,
  pointerFromEvent,
  pointerVisible,
  sizeFor,
  stepLabel,
  stepShare,
  type Point,
} from './workspace-desktop-model';

/* The workspace as a desktop: every task is a window on the ground, sized to the
   work inside it, and the user arranges them. The chat stays behind this surface
   and keeps its state; the Chat chip goes back to it, and the composer is the
   chat's own, left uncovered at the foot of the screen.

   The window carries its state in the title bar (dot, name, age, pill), its work
   in the body, and its own pointer: while Mute drives a window its pointer works
   inside that window and nowhere else, and the first move the user makes in that
   window takes the controls for that window only. */

type OpenPage = { tabId: string; url: string; active: boolean; preview?: string };
type Place = {
  x: number;
  y: number;
  w: number;
  h: number;
  z: number;
  max?: boolean;
  shut?: boolean;
};
type Layout = Record<string, Place>;
type Dir = 'move' | 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';

const STORE = 'mute.workspace.desktop.v3';
/* The browser is a window on this desk, not a task: it has an id of its own so the
   same drag, resize and stacking code carries it. */
const BROWSER = 'mute-browser';
/* The conversation is a window on this desk too. It holds a place in the same layout, so it drags,
   resizes and stacks by the same code as the work beside it instead of being a fixed column. */
const CHAT = 'mute-chat';
const COL_X = [24, 744];
const SIDE = 24;
const GAP = 14;

function readLayout(): Layout {
  try {
    const raw = window.localStorage.getItem(STORE);
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    return parsed && typeof parsed === 'object' ? (parsed as Layout) : {};
  } catch {
    return {};
  }
}

function writeLayout(layout: Layout) {
  try {
    window.localStorage.setItem(STORE, JSON.stringify(layout));
  } catch {
    /* A browser with storage off still gets the arrangement for this visit. */
  }
}

function freeSpot(layout: Layout, w: number, h: number, columns: number[]) {
  const bottoms = columns.map(() => 20);
  for (const place of Object.values(layout)) {
    if (place.shut || place.max) continue;
    columns.forEach((x, index) => {
      if (Math.abs(place.x - x) < 60)
        bottoms[index] = Math.max(bottoms[index], place.y + place.h + GAP);
    });
  }
  let column = 0;
  bottoms.forEach((bottom, index) => {
    if (bottom < bottoms[column]) column = index;
  });
  return { x: columns[column], y: bottoms[column], w, h, z: topZ(layout) + 1 };
}

function topZ(layout: Layout) {
  return Object.values(layout).reduce((high, place) => Math.max(high, place.z), 0);
}

/* The live page, as the app already draws it: the browser's own screen, fetched
   from the same endpoint the browser panel uses. A card carries the real page,
   not a grey panel. */
function usePageShot(active: boolean) {
  const [src, setSrc] = useState('');
  useEffect(() => {
    if (!active) {
      setSrc('');
      return;
    }
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    let previous = '';
    const tick = async () => {
      try {
        const response = await fetch('/api/browser/screen', {
          cache: 'no-store',
          credentials: 'same-origin',
        });
        if (stopped) return;
        if (response.ok) {
          const blob = await response.blob();
          if (stopped) return;
          const next = URL.createObjectURL(blob);
          setSrc(next);
          if (previous) URL.revokeObjectURL(previous);
          previous = next;
        }
      } catch {
        /* No browser on this machine: the card keeps the page it knows. */
      }
      if (!stopped) timer = setTimeout(() => void tick(), 2500);
    };
    void tick();
    return () => {
      stopped = true;
      clearTimeout(timer);
      if (previous) URL.revokeObjectURL(previous);
    };
  }, [active]);
  return src;
}

function Work({ task }: { task: Task }) {
  const steps = task.steps ?? [];
  const at = typeof task.stepIndex === 'number' ? task.stepIndex : 0;
  if (task.status === 'working') {
    const share = stepShare(task);
    return (
      <>
        <p className="mute-desk-line">{task.now || 'Working'}</p>
        <div
          className="mute-desk-progress"
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={steps.length}
          aria-valuenow={at + 1}
        >
          <span style={{ width: `${Math.round(share * 100)}%` }} />
        </div>
        <p className="mute-desk-step">{stepLabel(task)}</p>
        {steps.length > 0 && (
          <ol className="mute-desk-steps">
            {steps.map((step, index) => (
              <li
                key={`${index}-${step}`}
                data-state={index < at ? 'done' : index === at ? 'current' : 'next'}
              >
                <span className="mute-desk-mark" aria-hidden="true" />
                {step}
              </li>
            ))}
          </ol>
        )}
      </>
    );
  }
  if (task.status === 'needs_you')
    return (
      <>
        <p className="mute-desk-question">{task.question || task.now || 'Mute needs you.'}</p>
        {task.doneWhen && <p className="mute-desk-done-when">Done when {task.doneWhen}</p>}
        {steps.length > 0 && (
          <ol className="mute-desk-steps">
            {steps.map((step, index) => (
              <li
                key={`${index}-${step}`}
                data-state={index < at ? 'done' : index === at ? 'current' : 'next'}
              >
                <span className="mute-desk-mark" aria-hidden="true" />
                {step}
              </li>
            ))}
          </ol>
        )}
      </>
    );
  if (task.status === 'scheduled') {
    const when = task.nextCheck ? new Date(task.nextCheck) : null;
    return (
      <p className="mute-desk-line">
        Next run{' '}
        {when && !Number.isNaN(when.getTime())
          ? when.toLocaleString(undefined, {
              month: 'short',
              day: 'numeric',
              hour: 'numeric',
              minute: '2-digit',
            })
          : 'as scheduled'}
      </p>
    );
  }
  if (task.status === 'queued' || task.status === 'waiting') {
    const wait = task.waitingFor?.[0];
    return (
      <p className="mute-desk-line">
        {wait ? `Waiting for ${wait.who} ${wait.via}` : task.now || 'Waiting to start'}
      </p>
    );
  }
  return <p className="mute-desk-line">{task.result || task.now || 'Finished'}</p>;
}

/* Mute's pointer on a window comes from that window's own session: the live
   browser stream carries the points the session acted on, and nothing here
   animates a cursor. With no event the cursor is not drawn. */
function useSessionPointer(browserId: string | undefined) {
  const [point, setPoint] = useState<Point | null>(null);
  const [fresh, setFresh] = useState(false);
  const last = useRef<number | null>(null);
  useEffect(() => {
    setPoint(null);
    setFresh(false);
    last.current = null;
    if (!browserId) return;
    const controller = new AbortController();
    const watch = window.setInterval(() => setFresh(pointerVisible(last.current)), 500);
    void (async () => {
      try {
        const response = await fetch('/api/browser/live', {
          cache: 'no-store',
          credentials: 'same-origin',
          signal: controller.signal,
        });
        if (!response.ok || !response.body) return;
        const reader = response.body.getReader();
        const messages = new LiveMessageReader();
        for (;;) {
          const { value, done } = await reader.read();
          if (done || controller.signal.aborted) break;
          for (const message of messages.push(value)) {
            if (message.kind !== liveEventKind) continue;
            const next = pointerFromEvent(
              JSON.parse(new TextDecoder().decode(message.payload)) as {
                type?: string;
                points?: Point[];
                point?: Point;
              },
            );
            if (!next) continue;
            last.current = Date.now();
            setPoint(next);
          }
        }
      } catch {
        /* No session, no pointer. */
      }
    })();
    return () => {
      controller.abort();
      window.clearInterval(watch);
    };
  }, [browserId]);
  return fresh ? point : null;
}

/* A task that splits across helpers shows its parts, each with the line it last
   said; the task itself merges them and delivers one result. */
function Parts({ id }: { id: string }) {
  const { data } = usePageData<TaskDetail>(`/api/tasks/${id}`);
  const parts = partsOf(data?.events ?? []);
  if (parts.length === 0) return null;
  return (
    <div className="mute-desk-parts">
      <p className="mute-desk-parts-head">
        {parts.length} {parts.length === 1 ? 'part' : 'parts'}, one result
      </p>
      {parts.map((part, index) => (
        <div className="mute-desk-part" key={part.id}>
          <span
            className="mute-desk-dot"
            data-tone={part.state === 'failed' ? 'red' : 'green'}
            aria-hidden="true"
          />
          <span className="mute-desk-part-name">Helper {index + 1}</span>
          <span className="mute-desk-part-line">{part.line}</span>
        </div>
      ))}
      <p className="mute-desk-merge">Mute merges the parts and delivers one result.</p>
    </div>
  );
}

/* The page's own record, drawn.
   With a picture of the page the pins sit on the rows the record put them on. Without one - a
   machine with no browser, or a page that has not been photographed yet - the reading itself is
   drawn as the page: its blocks, in the page's own order, with a pin on each block the answer
   used. A block the record does not hold has no pin either way. */
function PagePins({
  reading,
  answer,
  picture,
}: {
  reading: ClaimSnapshot | null;
  answer: string;
  picture: boolean;
}) {
  const [box, setBox] = useState({ width: 0, height: 0 });
  const holder = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const node = holder.current;
    if (!node) return;
    const measure = () => setBox({ width: node.clientWidth, height: node.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  const used = reading && answer ? blocksUsedBy(reading, answer) : [];
  const isUsed = (block: ClaimBlock) =>
    used.some((one) => one.x === block.x && one.y === block.y && one.text === block.text);
  const pinOf = (block: ClaimBlock) =>
    used.findIndex((one) => one.x === block.x && one.y === block.y && one.text === block.text) + 1;
  if (!reading) return null;
  if (!picture) {
    const rows = [...reading.blocks].sort((a, b) => a.y - b.y || a.x - b.x).slice(0, 40);
    if (rows.length === 0) return null;
    return (
      <span className="mute-browser-lines" ref={holder}>
        {rows.map((block) => (
          <span
            className="mute-browser-line"
            data-used={isUsed(block) ? 'true' : 'false'}
            key={`${block.x}:${block.y}:${block.text}`}
          >
            {isUsed(block) && (
              <span className="mute-browser-pin mute-browser-pin-row">{pinOf(block)}</span>
            )}
            {block.text}
          </span>
        ))}
      </span>
    );
  }
  return (
    <span className="mute-browser-pins" ref={holder} aria-hidden={used.length === 0}>
      {used.map((block: ClaimBlock, index) => {
        const place = pinBox(block, { width: reading.pageWidth, height: reading.pageHeight }, box);
        if (!place) return null;
        return (
          <span
            key={`${block.x}:${block.y}:${index}`}
            className="mute-browser-pin"
            style={{ left: place.left, top: place.top, height: Math.max(14, place.height) }}
            title={block.text}
          >
            {index + 1}
          </span>
        );
      })}
    </span>
  );
}

function Pages({ pages, shot, cursor }: { pages: OpenPage[]; shot: string; cursor: Point | null }) {
  return (
    <div className="mute-desk-pages">
      {pages.map((page, index) => {
        const { host } = addressOf(page.url);
        return (
          <article
            className="mute-desk-page"
            key={page.tabId}
            data-live={page.active ? 'true' : 'false'}
          >
            <div className="mute-desk-shot">
              {page.active && shot ? (
                <img src={shot} alt="" draggable={false} />
              ) : (
                /* No text in the stand-in: the page's name and address are
                   written once, under the picture. A thumbnail that also
                   carried them said every fact twice in two weights. */
                <div className="mute-desk-sheet" aria-hidden="true">
                  <span className="mute-desk-sheet-line" />
                  <span className="mute-desk-sheet-line mute-desk-sheet-line-short" />
                </div>
              )}
              {page.active && cursor && (
                <span
                  className="mute-desk-cursor"
                  aria-hidden="true"
                  style={{ left: `${cursor.x * 100}%`, top: `${cursor.y * 100}%` }}
                />
              )}
              <span className="mute-desk-page-badge">{index + 1}</span>
            </div>
            <p className="mute-desk-page-name">{pageName(page.url)}</p>
            <p className="mute-desk-page-host">{host}</p>
          </article>
        );
      })}
    </div>
  );
}

export function WorkspaceDesktop({
  open,
  onClose,
  tasks,
  answers,
}: {
  open: boolean;
  onClose: () => void;
  tasks: Task[];
  /* The choices the task's question actually carries, by task id. */
  answers?: Record<string, string[]>;
}) {
  const { data } = usePageData<{ pages: OpenPage[] }>('/api/browser/pages');
  const { data: browser } = useBrowserState();
  const pages = data?.pages ?? [];
  const browserId = browser?.currentBrowser?.browserId;
  const cursor = useSessionPointer(open ? browserId : undefined);
  const ordered = useMemo(() => openTasks(tasks), [tasks]);
  const owner = ordered.find((task) => task.status === 'working') ?? ordered[0];
  const shot = usePageShot(open && Boolean(owner) && pages.some((page) => page.active));
  /* What the page said and where, kept when it was read. The window draws a pin only for a block
     the answer actually used, at the place the record holds: no record, no pin. */
  const activeTab = pages.find((page) => page.active)?.tabId ?? '';
  const { data: reading } = usePageData<{ reading: ClaimSnapshot | null }>(
    activeTab ? `/api/browser/claims?tabId=${encodeURIComponent(activeTab)}` : '',
  );
  const answerText = owner?.result ?? '';
  const [layout, setLayout] = useState<Layout>(() => readLayout());
  /* The surface ends where the composer begins, measured rather than guessed, so
     the chat's own composer stays whole under the desktop. */
  const [foot, setFoot] = useState(108);
  const [driving, setDriving] = useState<Record<string, boolean>>({});
  const canvas = useRef<HTMLDivElement>(null);
  const shells = useRef<Record<string, HTMLElement | null>>({});
  const drag = useRef<null | { id: string; dir: Dir; x: number; y: number; start: Place }>(null);
  const layoutRef = useRef(layout);
  layoutRef.current = layout;

  const apply = useCallback((change: (current: Layout) => Layout) => {
    setLayout((current) => {
      const next = change(current);
      writeLayout(next);
      return next;
    });
  }, []);

  useEffect(() => {
    if (!open) return;
    const measure = () => {
      const composer = document.querySelector('.composer-resting, .composer');
      const rect = composer?.getBoundingClientRect();
      setFoot(
        rect && rect.height > 0 ? Math.max(0, Math.round(window.innerHeight - rect.top + 6)) : 108,
      );
    };
    measure();
    window.addEventListener('resize', measure);
    const timer = window.setInterval(measure, 1000);
    return () => {
      window.removeEventListener('resize', measure);
      window.clearInterval(timer);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    apply((current) => {
      const width = canvas.current?.clientWidth ?? 1200;
      /* Two columns where the surface is narrow, three where there is room: the
         windows are the size of their work and the surface decides how many fit
         side by side, never the other way round. */
      const count = width >= 1180 ? 2 : 1;
      const column = Math.max(260, Math.floor((width - SIDE * 2 - GAP * (count - 1)) / count));
      const columns = Array.from({ length: count }, (_, index) => SIDE + index * (column + GAP));
      const placed: Layout = {};
      const slots = pages.length ? [{ id: BROWSER, status: 'browser' }, ...ordered] : ordered;
      /* A window that is no longer on the surface leaves no place behind: the
         stale place held a column open and pushed the next window down it. Only
         once the work is known, so a slow first read cannot wipe an arrangement. */
      let base = current;
      if (data) {
        const live = new Set([CHAT, ...slots.map((slot) => slot.id)]);
        const pruned = Object.entries(current).filter(([id]) => live.has(id));
        if (pruned.length !== Object.keys(current).length) base = Object.fromEntries(pruned);
      }
      /* The conversation keeps the left of the desk, the height of the window, and its own place
         in the arrangement so a drag or a resize survives a reload. */
      if (!base[CHAT] && !placed[CHAT])
        placed[CHAT] = {
          x: 8,
          y: 8,
          w: Math.max(340, Math.round(window.innerWidth * 0.46)),
          h: Math.max(240, window.innerHeight - 16),
          z: 1,
        };
      for (const task of slots) {
        if (base[task.id] || placed[task.id]) continue;
        const size = sizeFor(task.status);
        placed[task.id] = freeSpot(
          Object.assign({}, base, placed),
          Math.min(size.w, column),
          size.h,
          columns,
        );
      }
      return Object.keys(placed).length || base !== current ? { ...base, ...placed } : current;
    });
  }, [open, ordered, pages.length, data, apply]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  /* The conversation's place, published to CSS so the window itself moves without this component
     having to render it: the chat window wraps the desk, not the other way round. */
  useEffect(() => {
    if (!open) return;
    const place = layout[CHAT];
    const root = document.documentElement;
    if (!place) return;
    root.style.setProperty('--mute-chat-x', `${place.x}px`);
    root.style.setProperty('--mute-chat-y', `${place.y}px`);
    root.style.setProperty('--mute-chat-w', `${place.w}px`);
    root.style.setProperty('--mute-chat-h', `${place.h}px`);
    return () => {
      for (const name of ['x', 'y', 'w', 'h']) root.style.removeProperty(`--mute-chat-${name}`);
    };
  }, [open, layout]);

  const front = useCallback(
    (id: string) =>
      apply((current) => {
        const place = current[id];
        if (!place || place.z === topZ(current)) return current;
        return { ...current, [id]: { ...place, z: topZ(current) + 1 } };
      }),
    [apply],
  );

  /* The header drags it and two grips resize it, with the same arithmetic the task windows use.
     Attached by hand because the chat window is the desk's parent: its pointer events never reach
     the canvas the other windows listen on. */
  useEffect(() => {
    if (!open) return;
    const win = canvas.current?.closest('.chat-window') as HTMLElement | null;
    const head = win?.querySelector('.mute-head') as HTMLElement | null;
    if (!win || !head) return;
    let held: null | { dir: Dir; x: number; y: number; start: Place } = null;
    const start = (dir: Dir) => (event: PointerEvent) => {
      if (event.button !== 0) return;
      const place = layoutRef.current[CHAT];
      if (!place) return;
      held = { dir, x: event.clientX, y: event.clientY, start: { ...place } };
      event.preventDefault();
      event.stopPropagation();
      win.dataset.dragging = 'true';
      front(CHAT);
    };
    const shift = (event: PointerEvent) => {
      if (!held) return;
      const dx = event.clientX - held.x;
      const dy = event.clientY - held.y;
      const { dir, start: from } = held;
      apply((current) => {
        const place = current[CHAT];
        if (!place) return current;
        const next = { ...place };
        if (dir === 'move') {
          /* The conversation holds the composer at its foot, so it stays on the screen: it can be
             moved anywhere the window still fits, and no further. */
          next.x = Math.min(Math.max(8, from.x + dx), Math.max(8, window.innerWidth - place.w - 8));
          next.y = Math.min(
            Math.max(8, from.y + dy),
            Math.max(8, window.innerHeight - place.h - 8),
          );
        }
        if (dir.includes('e'))
          next.w = Math.min(
            Math.max(340, from.w + dx),
            Math.max(340, window.innerWidth - place.x - 8),
          );
        if (dir.includes('s'))
          next.h = Math.min(
            Math.max(240, from.h + dy),
            Math.max(240, window.innerHeight - place.y - 8),
          );
        return { ...current, [CHAT]: next };
      });
    };
    const stop = () => {
      held = null;
      delete win.dataset.dragging;
    };
    const grips = ['e', 's'].map((dir) => {
      const grip = document.createElement('span');
      grip.className = `mute-chat-grip mute-chat-grip-${dir}`;
      grip.setAttribute('aria-hidden', 'true');
      grip.addEventListener('pointerdown', start(dir as Dir));
      win.appendChild(grip);
      return grip;
    });
    head.addEventListener('pointerdown', start('move'));
    window.addEventListener('pointermove', shift);
    window.addEventListener('pointerup', stop);
    window.addEventListener('pointercancel', stop);
    return () => {
      head.removeEventListener('pointerdown', start('move'));
      window.removeEventListener('pointermove', shift);
      window.removeEventListener('pointerup', stop);
      window.removeEventListener('pointercancel', stop);
      for (const grip of grips) grip.remove();
    };
  }, [open, apply, front]);

  const begin = (id: string, dir: Dir) => (event: React.PointerEvent) => {
    const place = layout[id];
    if (!place) return;
    event.preventDefault();
    event.stopPropagation();
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    drag.current = { id, dir, x: event.clientX, y: event.clientY, start: { ...place } };
    front(id);
  };

  const move = (event: React.PointerEvent) => {
    const held = drag.current;
    if (!held) return;
    const dx = event.clientX - held.x;
    const dy = event.clientY - held.y;
    const start = held.start;
    apply((current) => {
      const place = current[held.id];
      if (!place) return current;
      const next = { ...place };
      if (held.dir === 'move') {
        next.x = Math.max(8, start.x + dx);
        next.y = Math.max(8, start.y + dy);
      } else {
        if (held.dir.includes('e')) next.w = Math.max(340, start.w + dx);
        if (held.dir.includes('s')) next.h = Math.max(150, start.h + dy);
        if (held.dir.includes('w')) {
          next.w = Math.max(340, start.w - dx);
          next.x = start.x + (start.w - next.w);
        }
        if (held.dir.includes('n')) {
          next.h = Math.max(150, start.h - dy);
          next.y = start.y + (start.h - next.h);
        }
      }
      return { ...current, [held.id]: next };
    });
  };

  const end = () => {
    drag.current = null;
  };

  /* A window is the size of its work: once it is drawn, its height is its own
     content, so no window ends in emptiness and none clips what it carries. The
     height is lifted before it is measured, because a box that already has a
     height reports that height back and nothing about what is inside it. */
  const packed = useRef(false);
  useEffect(() => {
    if (!open) return;
    let frame = 0;
    const passes = [0, 120, 420];
    /* Once the heights are measured the column is stacked with one gap between
       windows, and never again: after this the person's own placement is his. */
    const pack = (current: Layout): Layout => {
      const rows = Object.entries(current)
        .filter(([, place]) => !place.shut && !place.max)
        .sort((a, b) => a[1].y - b[1].y);
      const columns: { x: number; y: number }[] = [];
      const out: Layout = { ...current };
      for (const [id, place] of rows) {
        let column = columns.find((one) => Math.abs(one.x - place.x) < 60);
        if (!column) {
          column = { x: place.x, y: place.y };
          columns.push(column);
        }
        out[id] = { ...place, y: column.y };
        column.y += place.h + GAP;
      }
      return out;
    };
    const fit = () => {
      apply((current) => {
        const fitted: Layout = {};
        const shrunk: { x: number; bottom: number; delta: number }[] = [];
        for (const [id, node] of Object.entries(shells.current)) {
          const place = current[id];
          if (!node || !place || place.max) continue;
          const held = node.style.height;
          node.style.height = 'auto';
          const content = node.offsetHeight;
          node.style.height = held;
          const wanted = Math.min(620, Math.max(96, Math.round(content)));
          if (Math.abs(wanted - place.h) > 6) {
            fitted[id] = { ...place, h: wanted };
            /* The windows under this one were placed against the height it was
               given before it was measured, so they move up by what it gave
               back. Otherwise the room it gave up stays as a gap between two
               windows that is not a gap. */
            shrunk.push({ x: place.x, bottom: place.y + place.h, delta: wanted - place.h });
          }
        }
        if (!packed.current) {
          packed.current = true;
          return pack({ ...current, ...fitted });
        }
        if (!shrunk.length) return current;
        const moved: Layout = {};
        for (const [id, place] of Object.entries(current)) {
          let y = place.y;
          for (const change of shrunk) {
            if (Math.abs(place.x - change.x) >= 60 || place.y < change.bottom) continue;
            y += change.delta;
          }
          moved[id] = y === place.y ? place : { ...place, y };
        }
        return { ...current, ...moved, ...fitted };
      });
    };
    const timers = passes.map((delay) => window.setTimeout(fit, delay));
    const onResize = () => fit();
    window.addEventListener('resize', onResize);
    return () => {
      for (const timer of timers) window.clearTimeout(timer);
      window.removeEventListener('resize', onResize);
      if (frame) window.cancelAnimationFrame(frame);
    };
  });

  const toggleMax = (id: string) =>
    apply((current) => {
      const place = current[id];
      if (!place) return current;
      return { ...current, [id]: { ...place, max: !place.max, z: topZ(current) + 1 } };
    });

  if (!open) return null;

  const shut = ordered.filter((task) => layout[task.id]?.shut);
  const height = Object.values(layout).reduce(
    (low, place) => (place.shut ? low : Math.max(low, place.y + place.h + 24)),
    520,
  );

  return (
    <div
      className="mute-desk"
      role="dialog"
      aria-modal="true"
      aria-label="Workspace"
      style={{ bottom: foot }}
    >
      <div className="mute-desk-summary">
        <strong>{ordered.filter((task) => task.status === 'needs_you').length} need you</strong>
        <span>·</span>
        <span>{ordered.filter((task) => task.status === 'working').length} running</span>
        <span>·</span>
        <span>{tasks.filter((task) => task.status === 'failed').length} failed</span>
      </div>
      <div
        className="mute-desk-canvas"
        ref={canvas}
        style={{ minHeight: height }}
        onPointerMove={move}
        onPointerUp={end}
        onPointerCancel={end}
      >
        {ordered.length === 0 && (
          <p className="mute-desk-empty">
            Nothing is running right now. Ask Mute for something and it opens here.
          </p>
        )}
        {(() => {
          const place = layout[BROWSER];
          if (!pages.length || !place || place.shut) return null;
          const active = Math.max(
            0,
            pages.findIndex((page) => page.active),
          );
          const page = pages[active] ?? pages[0];
          const { host, path } = addressOf(page.url);
          const pill = pillFor('browser');
          const handBack = () =>
            apply((current) => ({
              ...current,
              [BROWSER]: { ...current[BROWSER], shut: true },
            }));
          return (
            <section
              className="mute-desk-window mute-browser-window"
              data-max={place.max ? 'true' : 'false'}
              data-state="browser"
              style={
                place.max
                  ? { zIndex: place.z }
                  : {
                      left: place.x,
                      top: place.y,
                      width: place.w,
                      height: place.h,
                      zIndex: place.z,
                    }
              }
              ref={(node) => {
                shells.current[BROWSER] = node;
              }}
              onPointerDown={() => front(BROWSER)}
              aria-label="Mute's browser"
            >
              <header
                className="mute-desk-bar"
                onPointerDown={begin(BROWSER, 'move')}
                onDoubleClick={() => toggleMax(BROWSER)}
              >
                <span className="mute-desk-dot" data-tone={pill.tone} aria-hidden="true" />
                <span className="mute-desk-name">Mute's browser</span>
                <span className="mute-desk-age">{host}</span>
                <span className="mute-desk-pill" data-tone={pill.tone}>
                  {pill.label}
                </span>
                <span className="mute-desk-controls">
                  <button
                    type="button"
                    className="mute-desk-control"
                    aria-label="Collapse window"
                    onPointerDown={(event) => event.stopPropagation()}
                    onClick={() =>
                      apply((current) => ({
                        ...current,
                        [BROWSER]: { ...current[BROWSER], h: Math.min(current[BROWSER].h, 60) },
                      }))
                    }
                  />
                  <button
                    type="button"
                    className="mute-desk-control"
                    aria-label={place.max ? 'Restore window' : 'Maximise window'}
                    onPointerDown={(event) => event.stopPropagation()}
                    onClick={() => toggleMax(BROWSER)}
                  />
                  <button
                    type="button"
                    className="mute-desk-control mute-desk-control-close"
                    aria-label="Close window"
                    onPointerDown={(event) => event.stopPropagation()}
                    onClick={handBack}
                  />
                </span>
              </header>
              <div className="mute-desk-body mute-browser-body">
                {/* The address is the page Mute is on, and the count is how many
                    pages it has open: the two facts a person needs to know where
                    they are before they read anything. */}
                <div className="mute-browser-bar">
                  <span className="mute-browser-address" title={page.url}>
                    <span className="mute-browser-host">{host}</span>
                    {path}
                  </span>
                  <span className="mute-browser-count">
                    page {active + 1} of {pages.length}
                  </span>
                </div>
                <div className="mute-browser-page">
                  {shot ? (
                    <img src={shot} alt="" draggable={false} />
                  ) : (
                    <div className="mute-browser-sheet" aria-hidden="true">
                      <span className="mute-browser-sheet-line" />
                      <span className="mute-browser-sheet-line" />
                      <span className="mute-browser-sheet-line mute-browser-sheet-short" />
                      <span className="mute-browser-sheet-line" />
                      <span className="mute-browser-sheet-line mute-browser-sheet-short" />
                    </div>
                  )}
                  {cursor && (
                    <span
                      className="mute-desk-cursor"
                      aria-hidden="true"
                      style={{ left: `${cursor.x * 100}%`, top: `${cursor.y * 100}%` }}
                    />
                  )}
                  <PagePins
                    reading={reading?.reading ?? null}
                    answer={answerText}
                    picture={Boolean(shot)}
                  />
                </div>
                <Pages pages={pages} shot={shot} cursor={cursor} />
              </div>
              <footer className="mute-desk-foot">
                <span className="mute-desk-dot" data-tone="quiet" aria-hidden="true" />
                <span className="mute-desk-driver">You have the controls</span>
                <button type="button" className="mute-desk-handback" onClick={handBack}>
                  Hand back to Mute
                </button>
              </footer>
              {(['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'] as Dir[]).map((dir) => (
                <span
                  key={dir}
                  className="mute-desk-grip"
                  data-dir={dir}
                  onPointerDown={begin(BROWSER, dir)}
                  aria-hidden="true"
                />
              ))}
            </section>
          );
        })()}
        {ordered.map((task) => {
          const place = layout[task.id];
          if (!place || place.shut) return null;
          const pill = pillFor(task.status);
          const mine = driving[task.id] !== false;
          const isOwner = task === owner && pages.length > 0;
          return (
            <section
              key={task.id}
              className="mute-desk-window"
              data-max={place.max ? 'true' : 'false'}
              data-state={task.status}
              style={
                place.max
                  ? { zIndex: place.z }
                  : {
                      left: place.x,
                      top: place.y,
                      width: place.w,
                      height: place.h,
                      zIndex: place.z,
                    }
              }
              ref={(node) => {
                shells.current[task.id] = node;
              }}
              onPointerDown={() => front(task.id)}
              onPointerMove={() => {
                if (driving[task.id] !== false)
                  setDriving((current) => ({ ...current, [task.id]: false }));
              }}
              aria-label={task.title}
            >
              <header
                className="mute-desk-bar"
                onPointerDown={begin(task.id, 'move')}
                onDoubleClick={() => toggleMax(task.id)}
              >
                <span className="mute-desk-dot" data-tone={pill.tone} aria-hidden="true" />
                <span className="mute-desk-name">{task.title}</span>
                <span className="mute-desk-age">{ageOf(task.updatedAt)}</span>
                <span className="mute-desk-pill" data-tone={pill.tone}>
                  {pill.label}
                </span>
                <span className="mute-desk-controls">
                  <button
                    type="button"
                    className="mute-desk-control"
                    aria-label="Collapse window"
                    onPointerDown={(event) => event.stopPropagation()}
                    onClick={() =>
                      apply((current) => ({
                        ...current,
                        [task.id]: { ...current[task.id], h: Math.min(current[task.id].h, 60) },
                      }))
                    }
                  />
                  <button
                    type="button"
                    className="mute-desk-control"
                    aria-label={place.max ? 'Restore window' : 'Maximise window'}
                    onPointerDown={(event) => event.stopPropagation()}
                    onClick={() => toggleMax(task.id)}
                  />
                  <button
                    type="button"
                    className="mute-desk-control mute-desk-control-close"
                    aria-label="Close window"
                    onPointerDown={(event) => event.stopPropagation()}
                    onClick={() =>
                      apply((current) => ({
                        ...current,
                        [task.id]: { ...current[task.id], shut: true },
                      }))
                    }
                  />
                </span>
              </header>
              <div className="mute-desk-body">
                <Work task={task} />
                {task.status === 'needs_you' && (
                  <div className="mute-desk-answers">
                    {(answers?.[task.id] ?? []).slice(0, 3).map((label) => (
                      <button
                        type="button"
                        className="mute-desk-answer"
                        key={label}
                        onClick={() => {
                          onClose();
                          if (task.questionMessageId)
                            window.dispatchEvent(
                              new CustomEvent('mute:focus-message', {
                                detail: { messageId: task.questionMessageId },
                              }),
                            );
                        }}
                      >
                        {label}
                      </button>
                    ))}
                    {(answers?.[task.id] ?? []).length === 0 && (
                      <button
                        type="button"
                        className="mute-desk-answer"
                        onClick={() => {
                          onClose();
                          window.setTimeout(() => {
                            document.querySelector<HTMLElement>('.composer-resting-field')?.click();
                          }, 60);
                        }}
                      >
                        Answer in chat
                      </button>
                    )}
                  </div>
                )}
                <Parts id={task.id} />
                {isOwner && <Pages pages={pages} shot={shot} cursor={cursor} />}
              </div>
              {/* The foot appears only when the person has taken this window: a
                  window Mute is driving asks nothing of him and says nothing. */}
              {!mine && (
                <footer className="mute-desk-foot">
                  <span className="mute-desk-dot" data-tone="quiet" aria-hidden="true" />
                  <span className="mute-desk-driver">You have the controls</span>
                  <button
                    type="button"
                    className="mute-desk-handback"
                    onClick={() => setDriving((current) => ({ ...current, [task.id]: true }))}
                  >
                    Hand back to Mute
                  </button>
                </footer>
              )}
              {(['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'] as Dir[]).map((dir) => (
                <span
                  key={dir}
                  className="mute-desk-grip"
                  data-dir={dir}
                  onPointerDown={begin(task.id, dir)}
                  aria-hidden="true"
                />
              ))}
            </section>
          );
        })}
      </div>
      {shut.length > 0 && (
        <div className="mute-desk-closed">
          {shut.map((task) => (
            <button
              key={task.id}
              type="button"
              className="mute-desk-restore"
              onClick={() =>
                apply((current) => ({
                  ...current,
                  [task.id]: { ...current[task.id], shut: false },
                }))
              }
            >
              {task.title}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
