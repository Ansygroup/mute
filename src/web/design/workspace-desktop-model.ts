import type { Task } from '../../shared/contracts';

/* The desktop's rules, kept away from the drawing so they can be checked on
   their own: which tasks get a window and in what order, how big each window is,
   what a window says, and where the session's own pointer is. */

export type Point = { x: number; y: number };

/* Every window says what state it is in, in the same words and colours: amber
   wants you, green is running or done, violet is a screen that is only scheduled,
   red broke, grey is idle. No task reaches the surface without one. */
export const PILLS: Record<string, { label: string; tone: string }> = {
  needs_you: { label: 'NEEDS YOU', tone: 'amber' },
  working: { label: 'RUNNING', tone: 'green' },
  queued: { label: 'QUEUED', tone: 'quiet' },
  waiting: { label: 'WAITING', tone: 'quiet' },
  scheduled: { label: 'SCHEDULED', tone: 'violet' },
  failed: { label: 'FAILED', tone: 'red' },
  done: { label: 'DONE', tone: 'green' },
  cancelled: { label: 'CLOSED', tone: 'quiet' },
  /* The browser is not a task: it is the screen Mute is working on, and violet is
     the colour this screen gives a surface that is not a piece of work. */
  browser: { label: 'BROWSER', tone: 'violet' },
};

export function pillFor(status: string) {
  return PILLS[status] ?? PILLS.queued;
}

export function sizeFor(status: string) {
  /* The browser is the widest window on the desk: a page and the pages beside it
     cannot be read in a narrow column. */
  if (status === 'browser') return { w: 780, h: 560 };
  if (status === 'needs_you') return { w: 660, h: 356 };
  if (status === 'working') return { w: 600, h: 330 };
  if (status === 'queued' || status === 'waiting' || status === 'scheduled')
    return { w: 460, h: 168 };
  return { w: 420, h: 150 };
}

/* The surface holds open work, in the order it asks to be seen: what wants the
   person first, then what is running, then what is queued, then what is only
   scheduled. A task that is done or cancelled is not work in progress and has no
   window here; it stays in the chat and in Tasks. */
const weight = (status: string) =>
  status === 'needs_you'
    ? 0
    : status === 'working' || status === 'running'
      ? 1
      : status === 'queued'
        ? 2
        : status === 'scheduled'
          ? 3
          : 4;

export function openTasks(tasks: Task[]) {
  return tasks
    .filter((task) => task.status !== 'cancelled' && task.status !== 'done')
    .map((task, index) => ({ task, index }))
    .sort((a, b) => weight(a.task.status) - weight(b.task.status) || a.index - b.index)
    .map((entry) => entry.task);
}

export function ageOf(iso: string, now = Date.now()) {
  const minutes = Math.max(0, Math.round((now - new Date(iso).getTime()) / 60000));
  if (minutes < 1) return 'now';
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.round(minutes / 60);
  return hours < 24 ? `${hours}h` : `${Math.round(hours / 24)}d`;
}

export function stepLabel(task: Task) {
  const steps = task.steps ?? [];
  const at = typeof task.stepIndex === 'number' ? task.stepIndex : 0;
  if (!steps.length) return 'step 1 of 1';
  return `step ${Math.min(at + 1, steps.length)} of ${steps.length}`;
}

export function stepShare(task: Task) {
  const steps = task.steps ?? [];
  const at = typeof task.stepIndex === 'number' ? task.stepIndex : 0;
  if (!steps.length) return 0;
  return Math.min(1, Math.max(0, (at + 1) / steps.length));
}

export function addressOf(url: string) {
  try {
    const parsed = new URL(url);
    const path = parsed.pathname === '/' ? '' : parsed.pathname;
    return { host: parsed.host.replace(/^www\./, ''), path };
  } catch {
    return { host: url, path: '' };
  }
}

export function pageName(url: string) {
  const { host, path } = addressOf(url);
  const parts = path.split('/').filter(Boolean);
  /* An address that ends in a number names the thing by the word before it, so a
     listing is "Rooms", not "2281". */
  const word = /^\d+$/.test(parts.at(-1) ?? '') ? parts.at(-2) : parts.at(-1);
  if (!word) return host;
  const words = decodeURIComponent(word)
    .replace(/[-_]+/g, ' ')
    .replace(/\.[a-z0-9]+$/i, '');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/* The pointer on a window is the session's, never a drawing: an event carries the
   point the session acted on, and with no event there is no cursor. */
export function pointerFromEvent(event: {
  type?: string;
  points?: Point[];
  point?: Point;
}): Point | null {
  if (event.type !== 'pointer' && event.type !== 'click' && event.type !== 'drag') {
    return event.type === 'typing' || event.type === 'scroll' ? (event.point ?? null) : null;
  }
  const point = event.points?.[0] ?? event.point;
  if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) return null;
  return point;
}

/* A session that stops sending pointer events stops showing a pointer. */
export const pointerStaleMs = 4000;

export function pointerVisible(lastAt: number | null, now = Date.now()) {
  return lastAt !== null && now - lastAt < pointerStaleMs;
}

/* Parts of a task: helper runs the task opened, each with the line it last said.
   One task still delivers one result, so the parts never become several results. */
export type Part = { id: string; line: string; state: 'working' | 'failed' };

export function partsOf(
  events: Array<{ parentRunId: string | null; summary: string; type: string }>,
) {
  const parts = new Map<string, Part>();
  for (const event of events) {
    if (!event.parentRunId) continue;
    parts.set(event.parentRunId, {
      id: event.parentRunId,
      line: event.summary,
      state: event.type === 'tool_failed' ? 'failed' : 'working',
    });
  }
  return [...parts.values()];
}
