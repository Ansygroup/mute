import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { pool } from './db.ts';
import { ownerId } from './config.ts';
import { moneyGate, privacyGate } from './gates.ts';
import { commandActions, compositeRuleQualifier } from '../shared/permission-rules.ts';
import { isAnyOf } from '../shared/action-spelling.ts';
import type { PermissionRule, PermissionRuleEffect } from '../shared/permission-rules.ts';
import { actionSpellings, sameAction } from '../shared/action-spelling.ts';

export interface ActivePermissionRule {
  id: string;
  effect: PermissionRuleEffect;
  action: string;
  qualifier: string;
  note: string;
}

// Actions a standing "allow" rule can never cover: rule changes, notification settings, spending limits and money always need a fresh decision.
export const allowExcludedActions = Object.freeze([
  'NOD_bug_report_send',
  'NOD_notification_preferences_update',
  'NOD_limits_update',
  'NOD_pay',
  'NOD_payment',
  'NOD_checkout',
  'NOD_purchase',
  'NOD_vault_payment',
  'NOD_voice_call',
]);

/*
 * Both spellings of every excluded name. A rule and a call meet here, and one of the two may still
 * carry the previous prefix: an exclusion that only knew one spelling would let a standing rule cover
 * a payment the moment the tools are renamed, which is the one thing a rule must never do.
 */
const excluded = new Set<string>(allowExcludedActions.flatMap((name) => actionSpellings(name)));

/*
 * The excluded list is compared by action rather than by string, because the product prefix is
 * changing, and an allow rule must not become able to cover a payment merely because the list
 * happens to spell that action the old way.
 */
const isExcluded = (action: string) =>
  excluded.has(action) || isAnyOf(action, allowExcludedActions);

/** Stable, case-folded serialization so qualifier matching does not depend on key order. */
export function canonicalArgs(args: Record<string, unknown>): string {
  const sort = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(sort);
    if (value && typeof value === 'object')
      return Object.fromEntries(
        Object.entries(value as Record<string, unknown>)
          .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
          .map(([key, entry]) => [key, sort(entry)]),
      );
    return value;
  };
  return JSON.stringify(sort(args)).toLowerCase();
}

export function ruleBasisQuote(rule: Pick<ActivePermissionRule, 'action' | 'qualifier' | 'note'>) {
  return (
    rule.note.trim() ||
    `Standing permission rule: ${rule.action}${rule.qualifier ? ` when "${rule.qualifier}"` : ''}`
  );
}

/** A shell that runs more than one thing: a standing rule can only name one simple command. */
const composite = /[;&|`]|\$\(/;

const normalized = (value: string) => value.trim().replace(/\s+/g, ' ').toLowerCase();

/**
 * Whether a rule's qualifier is this call's command.
 *
 * The qualifier is matched against the command field alone and exactly, never as a substring of the
 * arguments: a rule saved for `git status` was once matched by `curl ... | sh # git status` and by
 * any call whose arguments happened to carry the words. A command that chains, pipes or substitutes
 * never matches, because the rule names one command and the call would run more than that.
 */
export function qualifierMatches(qualifier: string, args: Record<string, unknown>): boolean {
  if (!qualifier) return true;
  const command = args.command;
  if (typeof command !== 'string') return false;
  const wanted = normalized(qualifier);
  const given = normalized(command);
  if (composite.test(wanted) || composite.test(given)) return false;
  return given === wanted;
}

/**
 * Deterministic standing-permission match. An "ask" match always wins and
 * makes the owner get asked. An "allow" match covers only its exact action
 * and its exact command, never an excluded action, and never anything the
 * money or privacy gate flags.
 */
export function matchPermissionRule(
  rules: readonly ActivePermissionRule[],
  action: string,
  args: Record<string, unknown>,
): ActivePermissionRule | undefined {
  const matches = rules.filter(
    (rule) =>
      (rule.action === 'any' || sameAction(rule.action, action)) &&
      qualifierMatches(rule.qualifier, args) &&
      /*
       * An allow rule with no qualifier names no command, so on a call that carries one it is a yes
       * to the tool's name and not to what would run: `rm -rf ~/Documents` would ride on a rule the
       * owner saved for `git status`. An ask rule keeps matching, because asking is never the
       * unsafe direction.
       */
      !(rule.effect === 'allow' && !rule.qualifier && typeof args.command === 'string'),
  );
  const ask = matches.find((rule) => rule.effect === 'ask');
  if (ask) return ask;
  // The gates run before an allow rule is honoured, so a standing rule cannot wave through a call
  // That spends money or sends workspace data out.
  if (isExcluded(action) || moneyGate(action, args) || privacyGate(action, args)) return undefined;
  return matches.find((rule) => rule.effect === 'allow');
}

export async function activePermissionRules(): Promise<ActivePermissionRule[]> {
  const { rows } = await pool.query<ActivePermissionRule>(
    `SELECT id,effect,action,qualifier,note FROM permission_rules
     WHERE owner_id=$1 AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at>now())
     ORDER BY created_at`,
    [ownerId],
  );
  return rows;
}

interface RuleRow {
  id: string;
  effect: PermissionRuleEffect;
  action: string;
  qualifier: string;
  note: string;
  created_at: Date;
  expires_at: Date | null;
  use_count: number;
  last_used_at: Date | null;
}

const toRule = (row: RuleRow): PermissionRule => ({
  id: row.id,
  effect: row.effect,
  action: row.action,
  qualifier: row.qualifier,
  note: row.note,
  createdAt: row.created_at.toISOString(),
  expiresAt: row.expires_at?.toISOString() ?? null,
  useCount: row.use_count,
  lastUsedAt: row.last_used_at?.toISOString() ?? null,
});

const ruleColumns = 'id,effect,action,qualifier,note,created_at,expires_at,use_count,last_used_at';

export async function listPermissionRules(): Promise<PermissionRule[]> {
  const { rows } = await pool.query<RuleRow>(
    `SELECT ${ruleColumns} FROM permission_rules WHERE owner_id=$1 AND revoked_at IS NULL ORDER BY created_at`,
    [ownerId],
  );
  return rows.map(toRule);
}

export const createRuleSchema = z.object({
  effect: z.enum(['allow', 'ask']),
  action: z.string().trim().min(1).max(200),
  qualifier: z.string().trim().max(500).optional().default(''),
  note: z.string().trim().max(500).optional().default(''),
  expiresAt: z.string().trim().max(60).optional().nullable(),
});

/*
 * An allow rule for a workspace command that names no command would allow every command of that
 * action, including a delete, so it is refused when it is saved rather than left to do nothing when
 * it is matched. An ask rule needs no command: asking about every command is the safe side.
 */
export function allowRuleNamesNoCommand(rule: {
  effect: PermissionRuleEffect;
  action: string;
  qualifier: string;
}): boolean {
  return rule.effect === 'allow' && sameAction(rule.action, commandActions[0]) && !rule.qualifier;
}

export async function createPermissionRule(input: unknown): Promise<PermissionRule> {
  const parsed = createRuleSchema.parse(input ?? {});
  if (compositeRuleQualifier(parsed))
    throw Object.assign(
      new Error(
        'A command with a pipe, a chain or a substitution cannot be governed by a rule: the approval would cover the text and not what the text fetches. Write a rule for the single command, or run this one yourself.',
      ),
      { statusCode: 400 },
    );
  if (allowRuleNamesNoCommand(parsed))
    throw Object.assign(
      new Error(
        'An allow rule for a workspace command needs the exact command; without one it would allow every command, including a delete.',
      ),
      { statusCode: 400 },
    );
  const expiresAt = parsed.expiresAt ? new Date(parsed.expiresAt) : null;
  if (expiresAt && (Number.isNaN(expiresAt.getTime()) || expiresAt.getTime() <= Date.now()))
    throw Object.assign(new Error('The expiry must be a future date and time.'), {
      statusCode: 400,
    });
  const { rows } = await pool.query<RuleRow>(
    `INSERT INTO permission_rules(owner_id,effect,action,qualifier,note,expires_at)
     VALUES ($1,$2,$3,$4,$5,$6) RETURNING ${ruleColumns}`,
    [ownerId, parsed.effect, parsed.action, parsed.qualifier, parsed.note, expiresAt],
  );
  return toRule(rows[0]!);
}

export async function revokePermissionRule(id: string): Promise<boolean> {
  const { rowCount } = await pool.query(
    'UPDATE permission_rules SET revoked_at=now() WHERE id=$1 AND owner_id=$2 AND revoked_at IS NULL',
    [id, ownerId],
  );
  return (rowCount ?? 0) > 0;
}

export async function recordPermissionRuleUse(id: string): Promise<void> {
  await pool.query(
    'UPDATE permission_rules SET use_count=use_count+1,last_used_at=now() WHERE id=$1 AND owner_id=$2',
    [id, ownerId],
  );
}

export function registerPermissionRuleRoutes(app: FastifyInstance) {
  app.get('/api/rules', async () => ({ rules: await listPermissionRules() }));
  app.post('/api/rules', async (request) => createPermissionRule(request.body));
  app.post<{ Params: { id: string } }>('/api/rules/:id/revoke', async (request, reply) => {
    if (!(await revokePermissionRule(request.params.id)))
      return reply.code(404).send({ error: 'No active rule with this id.' });
    return { revoked: true };
  });
}
