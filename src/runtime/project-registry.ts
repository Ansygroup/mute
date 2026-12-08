// The index of the owner's projects: one line each, read before any task.
// A project arrives once, as a link or a file, and it stays.
// Each line keeps its name, its link, what it is for, and the last commit Mute synced with.
// Reading every project to answer one question is what makes a task expensive.
// So the index is the only thing read up front, and a project's file is read only when named.
export interface ProjectLine {
  name: string;
  url: string;
  purpose: string;
  synced: string;
}

export function projectSlug(url: string): string {
  const trimmed = url
    .trim()
    .replace(/\.git$/, '')
    .replace(/\/$/, '');
  const parts = trimmed.split('/').filter(Boolean);
  return (parts.at(-1) ?? 'project').toLowerCase().replace(/[^a-z0-9._-]+/g, '-');
}

export function indexLine(line: ProjectLine): string {
  const one = (text: string) => text.replace(/\s+/g, ' ').replace(/\|/g, '/').trim();
  return `| ${one(line.name)} | ${one(line.url)} | ${one(line.purpose)} | ${one(line.synced)} |`;
}

export const indexHeader = [
  '| Project | Link | What it is for | Synced |',
  '| --- | --- | --- | --- |',
].join('\n');

export function renderIndex(lines: ProjectLine[]): string {
  const sorted = [...lines].sort((a, b) => a.name.localeCompare(b.name));
  return [indexHeader, ...sorted.map(indexLine)].join('\n');
}

export function parseIndex(text: string): ProjectLine[] {
  const rows = text.split('\n').filter((row) => row.startsWith('| '));
  return rows
    .slice(2)
    .map((row) => row.split('|').map((cell) => cell.trim()))
    .filter((cells) => cells.length >= 6)
    .map((cells) => ({ name: cells[1]!, url: cells[2]!, purpose: cells[3]!, synced: cells[4]! }))
    .filter((line) => line.name && line.url);
}

// Cheap on purpose: substring over the index only.
// A question about one project costs the index and nothing else, and no project file is opened.
export function searchIndex(lines: ProjectLine[], query: string): ProjectLine[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return lines;
  return lines.filter((line) => {
    const haystack = `${line.name} ${line.url} ${line.purpose}`.toLowerCase();
    return words.every((word) => haystack.includes(word));
  });
}
