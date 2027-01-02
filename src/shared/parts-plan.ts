import { agentLimits } from './agent-limits.ts';

/**
 * One task split into parts that run at the same time, and one agent that merges them.
 *
 * The plan is data, not prose: the split is checked here (no cycle, no unknown dependency, no more
 * parts than this deployment runs at once) and the order the parts run in is computed from `needs`,
 * so a part that depends on another waits for it instead of racing it.
 *
 * The whole task is one context. Every part is given the request and the facts, so a part never
 * starts from a blank page, and every part's result goes back into that context, so the merge agent
 * reads what the parts found rather than a summary of a summary.
 */
export interface PartSpec {
  id: string;
  title: string;
  instruction: string;
  /** Parts whose results this one needs. Empty means it can start immediately. */
  needs: string[];
}

export interface MergeSpec {
  title: string;
  instruction: string;
}

export interface PartsPlan {
  /** The task as the owner asked for it, in one or two sentences. */
  request: string;
  /** What the whole task already knows: files, constraints, the owner's limits. */
  facts: string[];
  parts: PartSpec[];
  merge: MergeSpec;
}

/**
 * A part's own state, in the words the owner reads: queued, running, needs you, done or failed.
 * `needs-you` is a part that stopped before it finished and needs the owner; `failed` is a part that
 * ended in an error. Neither stops the others.
 */
export type PartStatus = 'queued' | 'running' | 'needs-you' | 'done' | 'failed';

export interface PartRecord {
  id: string;
  title: string;
  /** The agent that ran this part: its own session and its own browser. */
  agent: string | null;
  status: PartStatus;
  /** What the part found, as its agent wrote it. Empty until it answers. */
  text: string;
  /** Why it stopped, when it did not finish. */
  reason?: string;
  wallMs: number;
}

const partId = /^[a-z0-9][a-z0-9-]{0,23}$/;

/**
 * How many parts one plan may have.
 *
 * The same number as the parts that run at once: a plan of five parts on a deployment that runs
 * three does not finish sooner, it only makes the first three slower and the last two wait. A task
 * that needs more is two runs.
 */
export const maxPlanParts = agentLimits.parallelParts;

function fail(reason: string): never {
  throw new Error(reason);
}

/**
 * The order the parts run in: each wave holds the parts whose dependencies are all in an earlier
 * wave, so everything in one wave can run at the same time.
 *
 * A plan that cannot be ordered is refused rather than run in some order: a cycle means the split
 * is not a split, and running it would produce parts that read each other's missing results.
 */
export function planWaves(plan: PartsPlan): PartSpec[][] {
  if (!plan.request.trim()) fail('A parts plan needs the task it splits.');
  if (!plan.parts.length) fail('A parts plan needs at least one part.');
  if (plan.parts.length > maxPlanParts)
    fail(
      `A plan has at most ${maxPlanParts} parts, and this one has ${plan.parts.length}: split the task into two runs instead.`,
    );
  if (!plan.merge.title.trim() || !plan.merge.instruction.trim())
    fail('A parts plan needs one merge agent with a title and an instruction.');

  const byId = new Map<string, PartSpec>();
  for (const part of plan.parts) {
    if (!partId.test(part.id))
      fail(
        `Part id ${JSON.stringify(part.id)} must be lowercase letters, digits or dashes, up to 24 characters.`,
      );
    if (byId.has(part.id))
      fail(`Two parts share the id ${part.id}, so their results cannot be told apart.`);
    if (!part.title.trim()) fail(`Part ${part.id} needs a title.`);
    if (!part.instruction.trim()) fail(`Part ${part.id} needs an instruction.`);
    byId.set(part.id, part);
  }
  for (const part of plan.parts)
    for (const need of part.needs) {
      if (need === part.id) fail(`Part ${part.id} cannot need itself.`);
      if (!byId.has(need)) fail(`Part ${part.id} needs ${need}, which is not a part of this plan.`);
    }

  const remaining = new Map(plan.parts.map((part) => [part.id, part]));
  const done = new Set<string>();
  const waves: PartSpec[][] = [];
  while (remaining.size) {
    const wave = [...remaining.values()].filter((part) => part.needs.every((one) => done.has(one)));
    if (!wave.length) {
      const stuck = [...remaining.keys()].join(', ');
      fail(`Parts ${stuck} wait on each other in a cycle, so no order runs them.`);
    }
    waves.push(wave);
    for (const part of wave) {
      remaining.delete(part.id);
      done.add(part.id);
    }
  }
  return waves;
}

/** Every part id in the plan, in the order the plan lists them. */
export function partIds(plan: PartsPlan): string[] {
  return plan.parts.map((part) => part.id);
}

function factsBlock(plan: PartsPlan): string {
  if (!plan.facts.length) return '';
  return `\n\nWhat the task already knows:\n${plan.facts.map((fact) => `- ${fact}`).join('\n')}`;
}

function foundBlock(records: readonly PartRecord[]): string {
  const answered = records.filter(
    (record) => record.status !== 'queued' && record.status !== 'running',
  );
  if (!answered.length) return '';
  return `\n\nWhat other parts found:\n${answered
    .map(
      (record) =>
        `- ${record.title} (${record.id}, ${record.status}): ${
          record.text.trim() || record.reason || 'nothing yet'
        }`,
    )
    .join('\n')}`;
}

/**
 * What one part's agent is asked: the whole task, its own part, and what the parts before it found.
 *
 * The task is in every part's prompt on purpose. A part that starts from a blank context duplicates
 * the work of the others and contradicts them, and the merge agent then has to arbitrate between
 * two answers that never knew about each other.
 */
export function partPrompt(plan: PartsPlan, part: PartSpec, found: readonly PartRecord[]): string {
  return [
    `The task: ${plan.request.trim()}${factsBlock(plan)}`,
    `Your part (${part.id}): ${part.title}`,
    part.instruction.trim(),
    foundBlock(found).trim(),
    'Work only on your part. Write what you found, and say plainly what you could not check.',
  ]
    .filter((line) => line.trim())
    .join('\n\n');
}

/**
 * What the merge agent is asked: the whole task and every part's own words, including the parts
 * that did not finish. The merge agent is the one that delivers, so it needs the gaps, not only the
 * results.
 */
export function mergePrompt(plan: PartsPlan, records: readonly PartRecord[]): string {
  const missing = records.filter((record) => record.status !== 'done');
  return [
    `The task: ${plan.request.trim()}${factsBlock(plan)}`,
    plan.merge.instruction.trim(),
    `The parts, as each one's agent reported them:\n${records
      .map(
        (record) =>
          `## ${record.title} (${record.id}) - ${record.status}${
            record.reason ? `: ${record.reason}` : ''
          }\n${record.text.trim() || 'Nothing was reported for this part.'}`,
      )
      .join('\n\n')}`,
    missing.length
      ? `These parts did not finish: ${missing
          .map((record) => `${record.id} (${record.status})`)
          .join(', ')}. Say what is missing from the answer instead of filling it in yourself.`
      : 'Every part finished. Deliver one answer from them.',
  ]
    .filter((line) => line.trim())
    .join('\n\n');
}
