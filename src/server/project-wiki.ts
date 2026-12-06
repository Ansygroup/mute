import type { ProjectMemoryEntry, ProjectMemoryKind } from './project-memory.ts';

const projectKeyPattern = /^[a-z0-9][a-z0-9-]{0,62}$/;
const entryIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const sections: [ProjectMemoryKind, string][] = [
  ['task', 'Tasks'],
  ['idea', 'Ideas'],
  ['decision', 'Decisions'],
  ['fact', 'Facts'],
  ['reflection', 'Reflections'],
];

export type ProjectWikiOptions = {
  now?: Date;
  bodyLimit?: number;
  truncated?: boolean;
};

export function wikiLinkTarget(entry: Pick<ProjectMemoryEntry, 'refId'>) {
  return entry.refId !== null && entryIdPattern.test(entry.refId) ? entry.refId : undefined;
}

export function wikiText(text: string) {
  return text
    .replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, ' ')
    .replace(/[\\`*_{}[\]()<>#|~^=$%!&]/g, '\\$&')
    .trim();
}

function fence(text: string) {
  const longest = Math.max(0, ...(text.match(/`+/g) ?? []).map((run) => run.length));
  const marks = '`'.repeat(Math.max(3, longest + 1));
  return `${marks}text\n${text}\n${marks}`;
}

function label(id: string, kind: ProjectMemoryKind | undefined) {
  return `${kind ?? 'entry'} ${id.slice(0, 8)}`;
}

function link(id: string, kind: ProjectMemoryKind | undefined) {
  return `[[#${id}|${label(id, kind)}]]`;
}

function state(entry: ProjectMemoryEntry) {
  if (entry.status === null) return '';
  return entry.blockedBy ? ` (${entry.status}: ${entry.blockedBy})` : ` (${entry.status})`;
}

function item(
  entry: ProjectMemoryEntry,
  kinds: Map<string, ProjectMemoryKind>,
  inbound: ProjectMemoryEntry[],
  bodyLimit: number | undefined,
) {
  const target = wikiLinkTarget(entry);
  const lines = [
    `### ${entry.id}`,
    '',
    `- Kind: ${entry.kind}${state(entry)}, priority ${entry.priority}`,
    `- Title: ${wikiText(entry.title)}`,
  ];
  if (target) lines.push(`- Links to: ${link(target, kinds.get(target))}`);
  else if (entry.refId !== null) lines.push(`- Ref: ${wikiText(entry.refId)}`);
  if (inbound.length > 0)
    lines.push(`- Linked from: ${inbound.map((other) => link(other.id, other.kind)).join(', ')}`);
  if (entry.source !== null) lines.push(`- Source: ${wikiText(entry.source)}`);
  if (entry.wakeAt) lines.push(`- Wake at: ${entry.wakeAt}`);
  lines.push(`- Created: ${entry.createdAt}, updated: ${entry.updatedAt}`);
  const body = entry.body.replaceAll('\r', '');
  if (body.trim()) {
    const cut = bodyLimit !== undefined && body.length > bodyLimit;
    if (cut) lines.push(`- Body: first ${bodyLimit} of ${body.length} characters`);
    lines.push('', fence(cut ? body.slice(0, bodyLimit) : body));
  }
  return lines.join('\n');
}

export function projectWiki(
  project: string,
  entries: readonly ProjectMemoryEntry[],
  options: ProjectWikiOptions = {},
) {
  if (!projectKeyPattern.test(project)) throw new Error('Not a project key.');
  const own = entries.filter((entry) => entry.project === project);
  const kinds = new Map(own.map((entry) => [entry.id, entry.kind]));
  const inbound = new Map<string, ProjectMemoryEntry[]>();
  for (const entry of own) {
    const target = wikiLinkTarget(entry);
    if (target) inbound.set(target, [...(inbound.get(target) ?? []), entry]);
  }
  const lines = [
    '---',
    `project: ${project}`,
    `exported: ${(options.now ?? new Date()).toISOString()}`,
    `entries: ${own.length}`,
    `truncated: ${options.truncated === true}`,
    '---',
    '',
    `# ${project}`,
    '',
    '## Index',
    '',
  ];
  for (const [kind, heading] of sections) {
    const group = own.filter((entry) => entry.kind === kind);
    if (group.length === 0) continue;
    lines.push(`- ${heading} (${group.length})`);
    for (const entry of group)
      lines.push(`  - ${link(entry.id, entry.kind)}${state(entry)} ${wikiText(entry.title)}`);
  }
  if (own.length === 0) lines.push('- No entries yet.');
  for (const [kind, heading] of sections) {
    const group = own.filter((entry) => entry.kind === kind);
    if (group.length === 0) continue;
    lines.push('', `## ${heading}`);
    for (const entry of group)
      lines.push('', item(entry, kinds, inbound.get(entry.id) ?? [], options.bodyLimit));
  }
  return `${lines.join('\n')}\n`;
}

export type WikiCheckLimits = {
  openDays: number;
  wakeDays: number;
  factDays: number;
};

export const wikiCheckDefaults: WikiCheckLimits = { openDays: 14, wakeDays: 7, factDays: 90 };

const dayMs = 24 * 60 * 60 * 1000;
const linkedKinds = new Set<ProjectMemoryKind>(['decision', 'reflection', 'idea']);
const openStatuses = new Set(['open', 'in_progress', 'blocked']);

function shownEntry(entry: ProjectMemoryEntry) {
  return { id: entry.id, kind: entry.kind, title: entry.title };
}

function staleReason(entry: ProjectMemoryEntry, now: number, limits: WikiCheckLimits) {
  const updated = Date.parse(entry.updatedAt);
  if (entry.status !== null && openStatuses.has(entry.status)) {
    if (
      entry.status === 'open' &&
      entry.wakeAt &&
      Date.parse(entry.wakeAt) < now - limits.wakeDays * dayMs
    )
      return `wake time passed more than ${limits.wakeDays} days ago`;
    if (updated < now - limits.openDays * dayMs)
      return `${entry.status} and not updated in ${limits.openDays} days`;
  }
  if (entry.kind === 'fact' && updated < now - limits.factDays * dayMs)
    return `fact not updated in ${limits.factDays} days`;
}

export function checkProjectWiki(
  project: string,
  entries: readonly ProjectMemoryEntry[],
  options: { now?: Date; limits?: Partial<WikiCheckLimits> } = {},
) {
  if (!projectKeyPattern.test(project)) throw new Error('Not a project key.');
  const limits = { ...wikiCheckDefaults, ...options.limits };
  const now = (options.now ?? new Date()).getTime();
  const own = entries.filter((entry) => entry.project === project);
  const ids = new Set(own.map((entry) => entry.id));
  const linked = new Set<string>();
  for (const entry of own) {
    const target = wikiLinkTarget(entry);
    if (target && ids.has(target)) linked.add(target);
  }
  const broken = own.flatMap((entry) => {
    const target = wikiLinkTarget(entry);
    return target && !ids.has(target) ? [{ ...shownEntry(entry), missing: target }] : [];
  });
  const orphans = own
    .filter((entry) => linkedKinds.has(entry.kind) && !entry.refId && !linked.has(entry.id))
    .map(shownEntry);
  const stale = own.flatMap((entry) => {
    const reason = staleReason(entry, now, limits);
    return reason ? [{ ...shownEntry(entry), reason }] : [];
  });
  return { entries: own.length, limits, broken, orphans, stale };
}
