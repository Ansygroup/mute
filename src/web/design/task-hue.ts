/* A task carries a hue. The hue paints its frame, its card's halo and dot, and its
   live page badge, so two tasks open at once never look like one. The hue is a
   stable hash of the task id over a fixed palette; when two open tasks would land
   on the same hue, the later one walks to the next so they stay distinguishable.
   Amber is last in the walk: it is the weakest of the palette on this ground. */
export type TaskHue = { name: string; rgb: string };

const PALETTE: TaskHue[] = [
  { name: 'violet', rgb: '139, 107, 240' }, // #8b6bf0, the default and Mute itself
  { name: 'teal', rgb: '45, 212, 191' }, // #2dd4bf
  { name: 'sky', rgb: '56, 189, 248' }, // #38bdf8
  { name: 'rose', rgb: '251, 113, 133' }, // #fb7185
  { name: 'lilac', rgb: '192, 132, 252' }, // #c084fc
  { name: 'mint', rgb: '52, 211, 153' }, // #34d399
  { name: 'amber', rgb: '251, 191, 36' }, // #fbbf24, last in the walk
];

export const defaultHue = PALETTE[0];

function hash(value: string) {
  let h = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    h ^= value.charCodeAt(index);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

/* The task that needs him most carries the hue the window takes: a task waiting on
   him outranks one that is working, and a working one outranks a finished one. */
export function rankTasks<T extends { id: string; status: string }>(tasks: T[]) {
  const weight = (status: string) =>
    status === 'needs_you' ? 0 : status === 'running' ? 1 : status === 'queued' ? 2 : 3;
  return [...tasks].sort((a, b) => weight(a.status) - weight(b.status));
}

export function hueFor(taskId: string, taken: string[] = []): TaskHue {
  const start = hash(taskId) % PALETTE.length;
  for (let step = 0; step < PALETTE.length; step += 1) {
    const candidate = PALETTE[(start + step) % PALETTE.length];
    if (!taken.includes(candidate.name)) return candidate;
  }
  return PALETTE[start];
}

export function hueVars(hue: TaskHue) {
  return { '--hue-rgb': hue.rgb } as React.CSSProperties;
}
