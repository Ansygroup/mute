import { hardGates, protectsGate } from './gates.ts';
import type { ProjectMemory, ProjectMemoryEntry } from './project-memory.ts';

export type ResumeMemory = Pick<ProjectMemory, 'write' | 'update' | 'read' | 'list' | 'projects'>;

export type PublicIdea = { title: string; url: string };

const stuckTitle = 'Find another way: ';

const trivialWords = new Set(
  'about after again also among because been before being best between both could does doing done during each even every from have having here into just like made make many more most much must need only other over same should some such than that their them then there these they this those through under until using very want ways were what when where which while will with within without would your'.split(
    ' ',
  ),
);

function words(value: string) {
  return (
    value
      .normalize('NFKC')
      .toLowerCase()
      .match(/[\p{L}\p{N}]+/gu) ?? []
  ).filter((word) => [...word].length >= 4 && !trivialWords.has(word));
}

export function publicQueryCheck(
  query: string,
  memoryTexts: readonly string[],
  consented = false,
): { allowed: true } | { allowed: false; reason: string } {
  const text = query.trim();
  if (!text || text.length > 200 || /[\r\n]/.test(text))
    return { allowed: false, reason: 'A public lookup takes one short line of text.' };
  const gate = hardGates('public_search', { query: text })[0];
  if (gate) return { allowed: false, reason: gate.reason };
  if (consented) return { allowed: true };
  const known = new Set(memoryTexts.flatMap(words));
  const shared = words(text).filter((word) => known.has(word));
  if (shared.length)
    return {
      allowed: false,
      reason: `The query repeats words from the project memory (${shared.length}). It needs the owner's consent for this exact query.`,
    };
  return { allowed: true };
}

export function ideasFrom(result: string) {
  return [...result.matchAll(/^\s*(?:[-*]\s*)?next idea:\s*(.+)$/gim)]
    .map((match) => match[1]!.trim().slice(0, 200))
    .filter(Boolean)
    .slice(0, 3)
    .map((title) => ({ title }));
}

export function createIdeaSeeker(options: {
  memory: ResumeMemory;
  lookup?: (query: string) => Promise<PublicIdea[]>;
  publicQuery?: (project: string, entry: ProjectMemoryEntry) => string | undefined;
  consent?: (query: string) => boolean;
  log?: (event: string, error: unknown) => void;
}) {
  const { memory } = options;
  const log = options.log ?? (() => {});

  async function texts(project: string) {
    return (await memory.list(project, { limit: 1000 })).map(
      (entry) => `${entry.title}\n${entry.body}`,
    );
  }

  return async function seekIdeas(project: string, entry: ProjectMemoryEntry, note: string) {
    const ideas = await memory.list(project, { kind: 'idea', limit: 1000 });
    const ownAgent =
      !(entry.source === 'own-agent' && entry.title.startsWith(stuckTitle)) &&
      !ideas.some((idea) => idea.refId === entry.id && idea.title.startsWith(stuckTitle));
    if (ownAgent)
      await memory.write(project, {
        kind: 'idea',
        title: `${stuckTitle}${entry.title}`.slice(0, 200),
        body: `The earlier attempt did not finish: ${note}\n\nRead this project's reflections and propose a different approach.`.slice(
          0,
          20_000,
        ),
        priority: entry.priority,
        source: 'own-agent',
        refId: entry.id,
      });
    const query = options.lookup && options.publicQuery?.(project, entry);
    if (!options.lookup || !query) return;
    const verdict = publicQueryCheck(
      query,
      await texts(project),
      options.consent?.(query) === true,
    );
    if (!verdict.allowed) {
      log('project_resume_public_refused', new Error(verdict.reason));
      return;
    }
    const found = await options.lookup(query).catch((error: unknown) => {
      log('project_resume_public_lookup', error);
      return [];
    });
    for (const idea of found.slice(0, 3)) {
      const title = idea.title.trim().slice(0, 200);
      const source = `public:${idea.url}`;
      if (!title || source.length > 200 || !/^public:https?:\/\//.test(source)) continue;
      if (protectsGate(`project-memory/${project}`, title)) continue;
      await memory.write(project, {
        kind: 'idea',
        title,
        body: `Public source: ${idea.url}`,
        priority: entry.priority - 1,
        source,
        refId: entry.id,
      });
    }
  };
}
