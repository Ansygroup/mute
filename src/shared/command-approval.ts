/**
 * One command, one yes.
 *
 * An owner rule that says "ask me before this command" stops the command and raises a card. The
 * card is a row in approvals, written with the tool name the runtime really has
 * (`NOD_workspace_command`) and the arguments it would run, so the yes covers the command line and
 * not a label. This module is the rule that decides which row covers which call, and it is the whole
 * of that decision: no database, no model, nothing to stub in a test.
 *
 * The row is spent when it is used, and the spending is done by the caller in one statement, so two
 * calls cannot both read the same yes. What is here is only what counts as a match.
 */
import { commandLine, compositeCommand } from './permission-rules.ts';

/** The action an approved command is recorded under: a tool name the runtime has, not a stand-in. */
export const commandApprovalAction = 'NOD_workspace_command';

/**
 * The longest command a card can show in full.
 *
 * A card that clips the command is not showing the thing it asks the owner to approve, and an
 * approval for a line nobody read is worse than a refusal: past this the command is refused and the
 * refusal names the limit. The number is the card's, so it lives beside the card's rule rather than
 * in whichever caller happens to raise one.
 */
export const commandCardLimit = 2_000;

/** Whether the owner could read this whole command on a card. */
export function fitsOnCard(command: string): boolean {
  return commandLine(command).length <= commandCardLimit;
}

/** Why a command is too long to approve, in words that name the limit and the length. */
export function commandTooLongRefusal(command: string): string {
  return `Not run: this command is ${commandLine(command).length} characters, and Mute's approval card shows ${commandCardLimit} in full. A command the card cannot show whole is refused rather than approved, so nothing ran. Shorten it, or run the parts you want.`;
}

/** The columns of an approval row this rule reads, named so a caller cannot pass the wrong shape. */
export interface CommandApprovalRow {
  id: string;
  action: string;
  turnId: string;
  command: string;
  status: string;
  consumedAt?: string | null;
}

/**
 * The approved, unspent row that covers this call, or nothing.
 *
 * Same turn, because a yes answers one question in one conversation and must not become a standing
 * permission. Same command after trimming and collapsing spaces, which is the comparison the rule's
 * qualifier already uses, and case-sensitive on purpose: the owner approved the line the card showed,
 * and a different line in different case is a different command. Approved and not yet consumed, so a
 * yes is spent once. Chained, piped or substituted commands never match, exactly as the rule
 * qualifier refuses to match them: one yes must not become a loop.
 */
export function commandApproval(input: {
  turnId: string;
  command: string;
  approvals: readonly CommandApprovalRow[];
}): CommandApprovalRow | undefined {
  const wanted = commandLine(input.command);
  /*
   * Both the raw line and the collapsed one are tested. The raw one is what the shell runs, and
   * `commandLine` collapses whitespace, so a newline disappears before the collapsed test can see
   * it: `ls -la\nrm -rf /tmp/x` collapses to `ls -la rm -rf /tmp/x`, which reads as one harmless
   * command while the shell runs two.
   */
  if (!wanted || compositeCommand(input.command) || compositeCommand(wanted)) return undefined;
  return input.approvals.find(
    (row) =>
      row.action === commandApprovalAction &&
      row.turnId === input.turnId &&
      row.status === 'approved' &&
      !row.consumedAt &&
      !compositeCommand(row.command) &&
      !compositeCommand(commandLine(row.command)) &&
      commandLine(row.command) === wanted,
  );
}
