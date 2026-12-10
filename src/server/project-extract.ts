import { protectsGate } from './gates.ts';
import type { ProjectMemory } from './project-memory.ts';

/*
 * Memory feeds itself: when a task on a project item closes, this reads what actually happened and
 * writes the part worth keeping into the project's memory. No model call: the finish note, the
 * paths its tool calls named and the owner's own lines carry the signal, and the rules below are
 * cheap and testable.
 *
 * What it writes is a fact or a decision, never a task or an idea, so nothing that arrives as text
 * can turn into work by itself. Every entry passes the same gate check the tool uses, and the file
 * map is one entry that is updated in place instead of a new entry on every pass.
 */

export const fileLimit = 20;
export const decisionLimit = 3;
export const fileMapTitle = 'Files the work touched';

const decisionLine = /^\s*(?:[-*]\s*)?(?:decision|قرار)\s*[:：-]\s*(.+)$/gim;
const filePath =
  /(?:^|[\s"'`(])((?:[\w.@-]+\/)*[\w.@-]+\.(?:ts|tsx|js|jsx|mjs|cjs|json|md|css|html|yml|yaml|sql|py|sh|rs|toml|txt))(?=[\s"'`),.:;]|$)/gim;

// A line that states a standing constraint rather than asking something.
// Kept tight on purpose: a question or a passing remark must not become a rule.
const ruleStart = /^(?:never|always|don't|do not|must|only|stop)\b/i;
const ruleArabic =
  /^(?:ممنوع|بلاش|لازم|عايز|عاوز|متنساش|متنسى|متلمس|متعمل|متبعت|متكلم|متغير|متضيف|متفتح|متكتب|متحاول|متفكر)/;
const question = /[?؟]\s*$/;

/** The paths a piece of text names, in the order it names them. */
export function pathsInText(text: string, limit = fileLimit) {
  return [...new Set([...text.matchAll(filePath)].map((match) => clean(match[1]!, 200)))].slice(
    0,
    limit,
  );
}

export type PathUse = { path: string; edited: boolean; uses: number };

/*
 * The file map is a map, not an archive: where the work lives, not everything the task opened.
 * A path a write, edit, create or patch named comes first, then one the task read more than once,
 * then a single read, and only what is left over after twenty is dropped.
 */
export function orderPaths(rows: readonly PathUse[], limit = fileLimit) {
  return [...rows]
    .sort(
      (a, b) =>
        Number(b.edited) - Number(a.edited) || b.uses - a.uses || a.path.localeCompare(b.path),
    )
    .map((row) => row.path)
    .slice(0, limit);
}

export type Extraction = { decisions: string[]; rules: string[]; files: string[] };

function clean(text: string, limit = 200) {
  const one = text.replace(/\s+/g, ' ').trim();
  return one.length > limit ? `${one.slice(0, limit - 1)}…` : one;
}

export function extractionFrom(input: {
  note: string;
  messages?: readonly string[];
  paths?: readonly string[];
}): Extraction {
  const decisions = [
    ...new Set(
      [...input.note.matchAll(decisionLine)].map((match) => clean(match[1]!)).filter(Boolean),
    ),
  ].slice(0, decisionLimit);
  const named = pathsInText(input.note);
  const files = [...new Set([...(input.paths ?? []), ...named])].slice(0, fileLimit);
  const rule = [...(input.messages ?? [])]
    .reverse()
    .map((message) => clean(message.split('\n')[0] ?? ''))
    .find(
      (line) =>
        line.length > 0 &&
        line.length <= 200 &&
        !question.test(line) &&
        (ruleStart.test(line) || ruleArabic.test(line)),
    );
  return { decisions, rules: rule ? [rule] : [], files };
}

function mergeFiles(previous: string, files: readonly string[]) {
  const kept = previous
    .split('\n')
    .map((line) => line.replace(/^-\s*/, '').trim())
    .filter(Boolean);
  return [...new Set([...files, ...kept])].slice(0, fileLimit);
}

export async function recordExtraction(
  memory: Pick<ProjectMemory, 'list' | 'write' | 'update'>,
  project: string,
  itemId: string,
  extraction: Extraction,
) {
  const writes: Array<{ kind: 'decision' | 'fact'; title: string; body?: string }> = [
    ...extraction.decisions.map((title) => ({ kind: 'decision' as const, title })),
    ...extraction.rules.map((rule) => ({ kind: 'fact' as const, title: `Owner said: ${rule}` })),
  ];
  if (extraction.files.length === 0 && writes.length === 0) return 0;
  const existing = await memory.list(project, { limit: 1000 });
  let written = 0;
  if (extraction.files.length) {
    const map = existing.find((entry) => entry.source === 'auto' && entry.title === fileMapTitle);
    const files = mergeFiles(map?.body ?? '', extraction.files);
    const body = files.map((file) => `- ${file}`).join('\n');
    if (!protectsGate(`project-memory/${project}`, body)) {
      if (map) await memory.update(project, map.id, { body });
      else
        await memory.write(project, {
          kind: 'fact',
          title: fileMapTitle,
          body,
          source: 'auto',
          refId: itemId,
        });
      written++;
    }
  }
  for (const write of writes) {
    if (protectsGate(`project-memory/${project}`, `${write.title}\n${write.body ?? ''}`)) continue;
    const same = existing.find(
      (entry) =>
        entry.kind === write.kind && entry.title.toLowerCase() === write.title.toLowerCase(),
    );
    if (same) continue;
    await memory.write(project, { ...write, source: 'auto', refId: itemId });
    written++;
  }
  return written;
}
