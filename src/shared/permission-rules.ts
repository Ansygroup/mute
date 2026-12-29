import { sameAction } from './action-spelling.ts';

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
export const commandActions = ['NOD_workspace_command'] as const;

export function namesCommand(action: string) {
  const name = action.trim();
  // The rule may be saved under either spelling of the action's name; both name the same command.
  return name === 'any' || commandActions.some((command) => sameAction(command, name));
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
  return rule.action.trim() === 'any'
    ? 'Name the exact command this rule allows. An Allow rule for "any" without a command allows every command of every action, which turns the ask off.'
    : 'Name the exact command this rule allows. An Allow rule without a command allows every command of that action, including a delete, which turns the ask off.';
}

/**
 * A shell that runs more than one thing: a standing rule can only name one simple command.
 *
 * The newline is in the class because `commandLine` collapses whitespace: `ls -la\nrm -rf /tmp/x`
 * becomes one line that reads as `ls -la rm -rf /tmp/x`, so a card built from it would name and
 * carry one command while the shell runs two. The same applies to a carriage return, which is how
 * a Windows client writes the same thing.
 */
const composite = /[;&|`\n\r]|\$\(/;

/** Whether this command line chains, pipes or substitutes, so it is never one named command. */
export function compositeCommand(command: string): boolean {
  return composite.test(command);
}

/** The comparison a rule's qualifier and an approval both use: trimmed, spaces collapsed. */
export function commandLine(command: string): string {
  return command.trim().replace(/\s+/g, ' ');
}

/*
 * A rule cannot govern a command that is really several. A pipe, a chain or a substitution is text
 * that names a fetch or a first step, and what runs is whatever that step produces - so a rule that
 * matched it would record consent to the text and not to what the text fetches. Refused when it is
 * saved, because a rule saved and never matched tells the owner nothing, and for an ask rule it
 * cannot match at all: the command matcher refuses composites for the same reason.
 */
export function compositeRuleQualifier(rule: { action: string; qualifier: string }): boolean {
  if (!(commandActions as readonly string[]).includes(rule.action)) return false;
  return Boolean(rule.qualifier.trim()) && compositeCommand(rule.qualifier);
}

/** The part of a rule that decides whether it names a command. */
export interface CommandAskRule {
  effect: PermissionRuleEffect;
  action: string;
  qualifier: string;
  note?: string;
}

/**
 * The owner's Ask rule that names this command, or nothing.
 *
 * An Ask rule with no qualifier asks for every call of the action, and a command action's every call
 * is every command, so it matches here too. A rule whose qualifier chains or pipes names no single
 * command and never matches, which is the same rule the qualifier comparison already applies.
 */
export function askRuleForCommand(
  rules: readonly CommandAskRule[],
  command: string,
): CommandAskRule | undefined {
  const given = commandLine(command);
  // The raw line as well as the collapsed one: a newline is a second command, and `commandLine`
  // collapses it away before the collapsed test can see it.
  if (!given || compositeCommand(command) || compositeCommand(given)) return undefined;
  return rules.find(
    (rule) =>
      rule.effect === 'ask' &&
      (rule.action === 'any' || (commandActions as readonly string[]).includes(rule.action)) &&
      (!rule.qualifier.trim() ||
        (!compositeCommand(rule.qualifier) && commandLine(rule.qualifier) === given)),
  );
}

/**
 * What the turn is told when a rule asks before its command.
 *
 * It never claims a question that was not asked: `asked` says whether a card was raised, and the
 * sentence follows it. The command is quoted, so the reader can see which one was stopped.
 */
export function commandAskedRefusal(
  command: string,
  options: { rule?: CommandAskRule; asked: boolean },
): string {
  const quoted = JSON.stringify(commandLine(command));
  const note = options.rule?.note?.trim();
  const why = note
    ? `your rule "${note}" asks before this command (${quoted})`
    : `your Rules page asks before this command (${quoted})`;
  return options.asked
    ? `Not run: ${why}. Mute raised a card for it; if you approve it there, it runs once.`
    : `Not run: ${why}, and Mute could not raise a card for it, so it did not run.`;
}
