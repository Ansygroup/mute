// Where the project index lives on disk: one index file, one file per project.
// A project that arrives once stays, and it stays readable by a later session.
// The index is the map, and the project's own file is the detail.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseIndex, projectSlug, renderIndex, type ProjectLine } from './project-registry.ts';

export const projectsDir = (dataRoot: string) => join(dataRoot, 'projects');
export const indexPath = (dataRoot: string) => join(projectsDir(dataRoot), 'index.md');
export const projectPath = (dataRoot: string, slug: string) =>
  join(projectsDir(dataRoot), `${slug}.md`);

export async function readIndex(dataRoot: string): Promise<ProjectLine[]> {
  try {
    return parseIndex(await readFile(indexPath(dataRoot), 'utf8'));
  } catch {
    return [];
  }
}

export async function readProject(dataRoot: string, slug: string): Promise<string | null> {
  try {
    return await readFile(projectPath(dataRoot, slug), 'utf8');
  } catch {
    return null;
  }
}

// The same project given twice updates its line instead of adding a second one.
// The link is the identity, so a re-read of the repository refreshes the synced commit.
export async function saveProject(
  dataRoot: string,
  input: { line: ProjectLine; body: string },
): Promise<void> {
  await mkdir(projectsDir(dataRoot), { recursive: true });
  const lines = await readIndex(dataRoot);
  const slug = projectSlug(input.line.url);
  const kept = lines.filter((line) => projectSlug(line.url) !== slug);
  await writeFile(indexPath(dataRoot), renderIndex([...kept, input.line]), 'utf8');
  await writeFile(projectPath(dataRoot, slug), input.body, 'utf8');
}
