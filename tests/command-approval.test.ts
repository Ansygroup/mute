import assert from 'node:assert/strict';
import test from 'node:test';
import {
  commandApproval,
  commandApprovalAction,
  commandCardLimit,
  commandTooLongRefusal,
  fitsOnCard,
  type CommandApprovalRow,
} from '../src/shared/command-approval.ts';

/*
 * A command the owner said to ask about is approved once, for the line the card showed, in the turn
 * that asked. These are the four cases the path has to get right: the yes runs the command once, a
 * second identical call is not covered by the spent yes, a command too long to show is refused
 * rather than approved, and a command that chains or pipes never matches an approval at all.
 */

const row = (over: Partial<CommandApprovalRow> = {}): CommandApprovalRow => ({
  id: over.id ?? 'a1',
  action: over.action ?? commandApprovalAction,
  turnId: over.turnId ?? 'turn-1',
  command: over.command ?? 'rm -rf build',
  status: over.status ?? 'approved',
  consumedAt: over.consumedAt ?? null,
});

test('an approved command is covered once, and spending it is what ends the cover', () => {
  const approved = row();
  assert.equal(
    commandApproval({ turnId: 'turn-1', command: 'rm -rf build', approvals: [approved] })?.id,
    'a1',
  );
  // The caller spends the row in the same statement that reads it; a spent row covers nothing.
  const spent = row({ status: 'used', consumedAt: '2026-12-25T11:00:00.000Z' });
  assert.equal(
    commandApproval({ turnId: 'turn-1', command: 'rm -rf build', approvals: [spent] }),
    undefined,
  );
});

test('a second identical call in the same turn is not covered by the spent approval', () => {
  const spent = row({ status: 'used', consumedAt: '2026-12-25T11:00:00.000Z' });
  const live = row({ id: 'a2' });
  // One yes must not become a loop: the first call spends it and the second sees nothing.
  assert.equal(
    commandApproval({ turnId: 'turn-1', command: 'rm -rf build', approvals: [spent, spent] }),
    undefined,
  );
  // A yes answers one turn, so a row raised in another turn never covers this call.
  assert.equal(
    commandApproval({ turnId: 'turn-2', command: 'rm -rf build', approvals: [live] }),
    undefined,
  );
});

test('a command too long for the card is refused, and the refusal names the limit', () => {
  const fits = 'a'.repeat(commandCardLimit);
  assert.equal(fitsOnCard(fits), true);
  assert.equal(fitsOnCard(`${fits}a`), false);
  const refusal = commandTooLongRefusal(`${fits}a`);
  assert.match(refusal, new RegExp(String(commandCardLimit)));
  assert.match(refusal, new RegExp(String(commandCardLimit + 1)));
  assert.match(refusal, /^Not run:/);
});

test('a chained, piped or substituted command never matches an approval', () => {
  /*
   * The newline is the one that was missing, and it is the worst of them: `commandLine` collapses
   * whitespace, so two lines become one line that reads as a single harmless command, the card names
   * and carries that line, and the shell runs both. Printed rather than argued -
   * `commandLine('ls -la\nrm -rf /tmp/x')` is `ls -la rm -rf /tmp/x`.
   */
  for (const command of [
    'rm -rf build && rm -rf src',
    'cat list | sh',
    'echo $(whoami)',
    'ls -la\nrm -rf /tmp/x',
    'ls -la\r\nrm -rf /tmp/x',
  ]) {
    const approved = row({ command });
    assert.equal(
      commandApproval({ turnId: 'turn-1', command, approvals: [approved] }),
      undefined,
      command,
    );
  }
});

test('the command is compared after trimming and collapsing spaces, and case matters', () => {
  const approved = row({ command: '  git   status  ' });
  assert.ok(
    commandApproval({ turnId: 'turn-1', command: 'git status', approvals: [approved] })?.id,
  );
  // The card showed one line; a different line in different case is a different command.
  assert.equal(
    commandApproval({ turnId: 'turn-1', command: 'GIT STATUS', approvals: [approved] }),
    undefined,
  );
});

test('a row for another action or another command covers nothing', () => {
  assert.equal(
    commandApproval({
      turnId: 'turn-1',
      command: 'rm -rf build',
      approvals: [row({ action: 'NOD_browser' })],
    }),
    undefined,
  );
  assert.equal(
    commandApproval({
      turnId: 'turn-1',
      command: 'rm -rf build',
      approvals: [row({ command: 'rm -rf src' })],
    }),
    undefined,
  );
});
