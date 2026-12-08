import { z } from 'zod';
import type { TaskKind, TaskSensitivity, TaskShape } from './task-tier.ts';

/**
 * Which task a turn is, decided from facts the turn already carries, by rules that
 * live in a file rather than in this module. A wrong classification is then a one-line
 * edit in that file, not a release: the owner can add a rule the same minute he finds
 * a turn that was classified wrongly.
 */

const kind = z.enum([
  'planning',
  'building',
  'review',
  'money',
  'private-data',
  'external-effect',
  'ordinary',
  'formatting',
  'extraction',
  'reminder',
  'public-summary',
]);

const sensitivity = z.enum(['public', 'internal', 'private']);

const when = z
  .object({
    source: z.array(z.string().min(1)).min(1).optional(),
    channel: z.array(z.string().min(1)).min(1).optional(),
    background: z.boolean().optional(),
    proactive: z.boolean().optional(),
    media: z.boolean().optional(),
    minPromptChars: z.number().int().nonnegative().optional(),
    maxPromptChars: z.number().int().nonnegative().optional(),
  })
  .strict();

const rule = z
  .object({
    name: z.string().min(1).max(80),
    when,
    kind: kind.optional(),
    sensitivity: sensitivity.optional(),
  })
  .strict();

export const tierRulesDocument = z
  .object({
    version: z.literal(1),
    default: z.object({ kind, sensitivity }).strict(),
    rules: z.array(rule),
  })
  .strict();

export type TierRules = z.infer<typeof tierRulesDocument>;
export type TierRule = z.infer<typeof rule>;

/** The facts a turn carries when it is created, which are the only ones a rule may read. */
export interface TurnFacts {
  source: string;
  channel: string;
  prompt: string;
  background: boolean;
  proactive: boolean;
  media: boolean;
}

export interface TurnClassification extends TaskShape {
  /** The rule that decided it, or `default` when no rule matched. */
  rule: string;
}

function matches(condition: TierRule['when'], facts: TurnFacts): boolean {
  if (condition.source && !condition.source.includes(facts.source)) return false;
  if (condition.channel && !condition.channel.includes(facts.channel)) return false;
  if (condition.background !== undefined && condition.background !== facts.background) return false;
  if (condition.proactive !== undefined && condition.proactive !== facts.proactive) return false;
  if (condition.media !== undefined && condition.media !== facts.media) return false;
  const length = [...facts.prompt].length;
  if (condition.minPromptChars !== undefined && length < condition.minPromptChars) return false;
  if (condition.maxPromptChars !== undefined && length > condition.maxPromptChars) return false;
  return true;
}

/**
 * The first rule that matches decides the turn; the document's default decides the
 * rest. Order is the rule file's order, so the owner controls precedence by moving a
 * rule, and every result names the rule that produced it.
 */
export function classifyTurn(facts: TurnFacts, document: TierRules): TurnClassification {
  for (const candidate of document.rules) {
    if (!matches(candidate.when, facts)) continue;
    return {
      kind: candidate.kind ?? document.default.kind,
      sensitivity: candidate.sensitivity ?? document.default.sensitivity,
      rule: candidate.name,
    };
  }
  return { ...document.default, rule: 'default' };
}

/**
 * Reads a rules file. A rule the code cannot understand stops the server with the
 * rule's name and the reason, because a rules file that is silently half-applied is
 * worse than one that refuses to load.
 */
export function parseTierRules(value: unknown, from: string): TierRules {
  const parsed = tierRulesDocument.safeParse(value);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const where = issue?.path.length ? ` at ${issue.path.join('.')}` : '';
    throw new Error(`The task tier rules in ${from} are not valid${where}: ${issue?.message}`);
  }
  const names = new Set<string>();
  for (const item of parsed.data.rules) {
    if (names.has(item.name))
      throw new Error(`The task tier rules in ${from} use the name "${item.name}" twice.`);
    names.add(item.name);
    if (Object.keys(item.when).length === 0)
      throw new Error(`The task tier rule "${item.name}" in ${from} has no condition.`);
    const { minPromptChars, maxPromptChars } = item.when;
    if (
      minPromptChars !== undefined &&
      maxPromptChars !== undefined &&
      minPromptChars > maxPromptChars
    )
      throw new Error(
        `The task tier rule "${item.name}" in ${from} asks for a minimum length above its maximum.`,
      );
  }
  return parsed.data;
}

/**
 * What ships today. The default is the middle tier and no rule matches on its own:
 * the file is the place to add a rule once a turn is seen classified wrongly, and
 * until then nothing changes behaviour.
 */
export const defaultTierRules: TierRules = {
  version: 1,
  default: { kind: 'ordinary', sensitivity: 'internal' },
  rules: [],
};
