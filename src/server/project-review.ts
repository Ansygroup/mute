import type { ProjectMemory, ProjectMemoryEntry } from './project-memory.ts';

/*
 * Self review: after a task says it finished, one check asks whether the note says what changed
 * and whether what it claims is backed by something a reader could look at. A defect goes back
 * into project memory as a reflection and the item reopens, so the next pass fixes it without the
 * owner asking. The owner's complaint that started this: work was reported as integrated and
 * nothing landed. Two reviews per item, then the defect stays recorded and the item is left
 * alone, because a loop that keeps reopening the same item spends tokens and never lands.
 */

export const reviewLimit = 2;

// A file, a commit, a link, a test result or a measured number: anything a reader can check.
const namedEvidence =
  /(\b[\w.-]+\.(?:ts|tsx|js|jsx|mjs|cjs|json|md|css|html|yml|yaml|sql|py|sh|rs|toml)\b)|(\b[0-9a-f]{7,40}\b)|(https?:\/\/\S+)|(\b(?:tests?|suites?|passed|passes|failing|green|red|ci|diff|commit|pr|pull request|checks?)\b)|(\b\d+\s*(?:ms|s|tests?|files?|lines?)\b)/i;

// The send path judges a reply; this judges a finish note. Each of these ways of saying a change
// Landed has to name something that shows it.
const completion =
  /\b(added|built|committed|created|deployed|developed|fixed|implemented|integrated|landed|merged|migrated|published|refactored|removed|renamed|replaced|updated|wired)\b/i;

export type ReviewDefect = { code: string; detail: string };

function sentences(text: string) {
  return text
    .split(/(?<=[.!?])\s+|\n+/)
    .map((sentence) => sentence.trim())
    .filter(Boolean);
}

export function reviewWork(result: string) {
  const text = result.trim();
  if (!text)
    return {
      claims: [] as string[],
      defects: [
        { code: 'no-note' as const, detail: 'The work finished without saying what changed.' },
      ],
    };
  const claims = sentences(text).filter((sentence) => completion.test(sentence));
  const defects: ReviewDefect[] = [];
  if (claims.length > 0 && !namedEvidence.test(text))
    defects.push({
      code: 'unverified-claim',
      detail: `It says "${flat(claims[0]!)}" and names no file, commit, test or link that shows it.`,
    });
  return { claims, defects };
}

function flat(text: string, limit = 160) {
  const one = text.replace(/\s+/g, ' ').trim();
  return one.length > limit ? `${one.slice(0, limit - 1)}…` : one;
}

export async function reviewCount(
  memory: Pick<ProjectMemory, 'list'>,
  project: string,
  entryId: string,
) {
  return (await memory.list(project, { kind: 'reflection', limit: 1000 })).filter(
    (entry) => entry.source === 'self-review' && entry.refId === entryId,
  ).length;
}

export type ReviewOutcome = { reopened: boolean; attempt: number; defects: ReviewDefect[] };

export async function reviewFinish(
  memory: Pick<ProjectMemory, 'list' | 'write' | 'update'>,
  project: string,
  entry: ProjectMemoryEntry,
  result: string,
  options: { limit?: number; defects?: readonly { code: string; detail: string }[] } = {},
): Promise<ReviewOutcome> {
  const defects: ReviewDefect[] = [...reviewWork(result).defects, ...(options.defects ?? [])];
  if (defects.length === 0) return { reopened: false, attempt: 0, defects };
  const attempt = (await reviewCount(memory, project, entry.id)) + 1;
  const limit = options.limit ?? reviewLimit;
  if (attempt > limit) return { reopened: false, attempt, defects };
  await memory.write(project, {
    kind: 'reflection',
    title: `Review: ${entry.title}`.slice(0, 200),
    body: defects
      .map((defect) => defect.detail)
      .join('\n')
      .slice(0, 20_000),
    source: 'self-review',
    refId: entry.id,
  });
  if (attempt >= limit) return { reopened: false, attempt, defects };
  await memory.update(project, entry.id, {
    status: 'open',
    blockedBy: null,
    priority: entry.priority + 1,
  });
  return { reopened: true, attempt, defects };
}
