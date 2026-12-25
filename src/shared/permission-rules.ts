import { actionNamesMatch, canonicalActionName } from './action-names.ts';

export type PermissionRuleEffect = 'allow' | 'ask';

export interface PermissionRule {
  id: string;
  effect: PermissionRuleEffect;
  /** An exact action name, or "any". */
  action: string;
  /**
   * Empty matches every call; otherwise the exact command this rule covers, compared after trimming
   * and collapsing spaces. A command that chains, pipes or substitutes never matches.
   */
  qualifier: string;
  note: string;
  createdAt: string;
  expiresAt: string | null;
  useCount: number;
  lastUsedAt: string | null;
}

/**
 * The actions whose calls carry a shell command, and "any", which covers them.
 *
 * An Allow rule for one of these with no command named is not a narrower rule: it covers every
 * command the action runs, including a delete. The page asks for the command instead of saving
 * that rule, and the reason is stated where the field is.
 */
export const commandActions = ['MUTE_workspace_command'] as const;

export function namesCommand(action: string) {
  const name = action.trim();
  return (
    name === 'any' ||
    (commandActions as readonly string[]).some((command) => actionNamesMatch(command, name))
  );
}

/**
 * Why this rule cannot be saved as it stands, in words a person reads on the page, or null.
 *
 * Only Allow is refused: an Ask rule with no command named asks for every call of the action,
 * which is what it says it does.
 */
export function qualifierProblem(rule: {
  effect: PermissionRuleEffect;
  action: string;
  qualifier: string;
}): string | null {
  if (rule.effect !== 'allow' || !namesCommand(rule.action) || rule.qualifier.trim()) return null;
  return canonicalActionName(rule.action.trim()) === 'any'
    ? 'Name the exact command this rule allows. An Allow rule for "any" without a command allows every command of every action, which turns the ask off.'
    : 'Name the exact command this rule allows. An Allow rule without a command allows every command of that action, including a delete, which turns the ask off.';
}
