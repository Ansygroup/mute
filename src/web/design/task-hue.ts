/* A task carries a hue. The hue paints its frame, its card's halo and dot, and its
   live page badge, so two tasks open at once never look like one. The hue is a
   stable hash of the task id over a fixed palette; when two open tasks would land
   on the same hue, the later one walks to the next so they stay distinguishable.
   The six hues are the whole set, all at equal perceived lightness, so no task
   looks louder than another; amber is last in the walk. Colour is never the only
   signal - every hue travels with a name, a number or a check. */
export type TaskHue = { name: string; rgb: string };

/* violet #c8aeff (the default, and Mute itself), sky #6bc9ff, teal #00c0b0,
   mint #6fd087, rose #ff99a4, amber #d79628 last in the walk. */
const PALETTE: TaskHue[] = [
  { name: 'violet', rgb: '200, 174, 255' },
  { name: 'sky', rgb: '107, 201, 255' },
  { name: 'teal', rgb: '0, 192, 176' },
  { name: 'mint', rgb: '111, 208, 135' },
  { name: 'rose', rgb: '255, 153, 164' },
  { name: 'amber', rgb: '215, 150, 40' },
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
