import type { ProjectMemory, ProjectMemoryEntry } from './project-memory.ts';

/*
 * A new session starts with the project's brief: its open work, its decisions, its facts and the
 * last reflections, in one bounded block. Reading every entry on every session is what makes a
 * long project expensive, so the brief is a budgeted index that names what it left out; an entry's
 * body is read only when an item is named. Measured 2026-12-09 on a twelve-entry fixture with the
 * body a real note keeps (about 300 characters each): the entries read in full are 4,809
 * characters, about 1,203 tokens, and the brief is 890, about 223.
 */

export const briefBudget = 2000;

const openStatuses = new Set(['open', 'in_progress', 'blocked']);
const openLimit = 12;
const decisionLimit = 8;
const factLimit = 8;
const reflectionLimit = 5;

function flat(text: string, limit = 120) {
  const one = text.replace(/\s+/g, ' ').trim();
  return one.length > limit ? `${one.slice(0, limit - 1)}…` : one;
}

function newestFirst(a: ProjectMemoryEntry, b: ProjectMemoryEntry) {
  return b.updatedAt.localeCompare(a.updatedAt) || b.createdAt.localeCompare(a.createdAt);
}

function line(entry: ProjectMemoryEntry) {
  const head = `- ${entry.kind} ${entry.id.slice(0, 8)}: ${flat(entry.title)}`;
  if (entry.status === null) return head;
  return `${head} (${entry.status}${entry.blockedBy ? `: ${entry.blockedBy}` : ''})`;
}

export type BriefOptions = { budget?: number };

export function projectBrief(
  project: string,
  entries: readonly ProjectMemoryEntry[],
  options: BriefOptions = {},
) {
  const budget = options.budget ?? briefBudget;
  const own = entries.filter((entry) => entry.project === project);
  const open = own
    .filter((entry) => entry.status !== null && openStatuses.has(entry.status))
    .sort((a, b) => b.priority - a.priority || newestFirst(a, b));
  const blocked = open.filter((entry) => entry.status === 'blocked');
  const sections: [string, ProjectMemoryEntry[]][] = [
    ['Open work', open.slice(0, openLimit)],
    [
      'Decisions',
      own
        .filter((entry) => entry.kind === 'decision')
        .sort(newestFirst)
        .slice(0, decisionLimit),
    ],
    [
      'Facts',
      own
        .filter((entry) => entry.kind === 'fact')
        .sort(newestFirst)
        .slice(0, factLimit),
    ],
    [
      'Last reflections',
      own
        .filter((entry) => entry.kind === 'reflection')
        .sort(newestFirst)
        .slice(0, reflectionLimit),
    ],
  ];
  const lines = [
    `Project ${project}: ${own.length} ${own.length === 1 ? 'entry' : 'entries'}, ${open.length} open, ${blocked.length} blocked.`,
  ];
  let shown = 0;
  for (const [heading, group] of sections) {
    if (group.length === 0) continue;
    lines.push(heading);
    for (const entry of group) {
      const row = line(entry);
      if (lines.join('\n').length + row.length + 1 > budget) break;
      lines.push(row);
      shown++;
    }
  }
  const left = own.length - shown;
  if (left > 0)
    lines.push(
      `Left out: ${left} of ${own.length} entries to stay inside ${budget} characters. Read one by name, or list a kind, before assuming the project has nothing else.`,
    );
  return lines.join('\n');
}

export async function projectBriefFor(
  memory: Pick<ProjectMemory, 'list'>,
  project: string,
  options: BriefOptions = {},
) {
  return projectBrief(project, await memory.list(project, { limit: 1000 }), options);
}

export type ProjectTaskContext = { project?: string; codeGraph?: boolean; projectBrief?: string };

// The brief text, or nothing when the project memory cannot be read: a task still runs.
export async function projectBriefText(memory: Pick<ProjectMemory, 'list'>, project: string) {
  return projectBriefFor(memory, project).catch(() => '');
}

// The context a project task runs with. The brief is memory, not an optional feature, so a project
// Task keeps it whether or not the resume loop is on. The project key and the code graph go with
// The tools they enable, so with the loop off the task keeps the memory and not a tool it cannot
// Use.
export function projectTaskContext<T extends ProjectTaskContext>(
  task: T,
  brief: string,
  options: { resume: boolean; codeGraph: boolean },
): T & { projectBrief?: string } {
  return {
    ...task,
    project: options.resume ? task.project : undefined,
    codeGraph: options.resume && options.codeGraph ? true : undefined,
    projectBrief: brief || undefined,
  };
}
