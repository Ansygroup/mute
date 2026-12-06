import type { ProjectMemoryEntry } from './project-memory.ts';

export type ResumePick =
  { kind: 'item'; project: string; entry: ProjectMemoryEntry } | { kind: 'idle' };

function group(entry: ProjectMemoryEntry, now: number) {
  if (entry.kind !== 'task' && entry.kind !== 'idea') return undefined;
  if (entry.status === 'in_progress') return 0;
  if (entry.status !== 'open') return undefined;
  if (entry.wakeAt && Date.parse(entry.wakeAt) > now) return undefined;
  return entry.kind === 'task' ? 1 : 2;
}

function order(a: string, b: string) {
  return a < b ? -1 : a > b ? 1 : 0;
}

type Ranked = { rank: number; project: string; entry: ProjectMemoryEntry };

function compare(a: Ranked, b: Ranked) {
  return (
    a.rank - b.rank ||
    b.entry.priority - a.entry.priority ||
    Date.parse(a.entry.createdAt) - Date.parse(b.entry.createdAt) ||
    order(a.project, b.project) ||
    order(a.entry.id, b.entry.id)
  );
}

export function nextProjectItem(
  entries: Readonly<Record<string, readonly ProjectMemoryEntry[]>>,
  now = Date.now(),
): ResumePick {
  let best: Ranked | undefined;
  for (const project of Object.keys(entries).sort(order))
    for (const entry of entries[project] ?? []) {
      const rank = group(entry, now);
      if (rank === undefined) continue;
      const candidate = { rank, project, entry };
      if (!best || compare(candidate, best) < 0) best = candidate;
    }
  return best ? { kind: 'item', project: best.project, entry: best.entry } : { kind: 'idle' };
}

export function nextWake(
  entries: Readonly<Record<string, readonly ProjectMemoryEntry[]>>,
  now = Date.now(),
) {
  let earliest: number | undefined;
  for (const list of Object.values(entries))
    for (const entry of list) {
      if (entry.kind !== 'task' && entry.kind !== 'idea') continue;
      if (entry.status !== 'open' || !entry.wakeAt) continue;
      const at = Date.parse(entry.wakeAt);
      if (at > now && (earliest === undefined || at < earliest)) earliest = at;
    }
  return earliest;
}
