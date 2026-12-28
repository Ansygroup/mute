import assert from 'node:assert/strict';
import test from 'node:test';
import { approvalContent } from '../src/server/action-presentation.ts';

/*
 * The card for an approved command. Every other field on this card is cut to keep a long message
 * readable; a cut command is not the thing being approved, so this one is shown whole, and a
 * command too long to show whole is refused before a card is ever raised.
 */
test('the card shows the whole command, past the length the other fields are cut at', () => {
  const long = `git commit -m "${'x'.repeat(3_000)}"`;
  const content = approvalContent('NOD_workspace_command', { command: long });
  assert.deepEqual(content, { fields: [{ label: 'Command', value: long }] });
  assert.deepEqual(approvalContent('NOD_workspace_command', { command: '   ' }), {});
  assert.deepEqual(approvalContent('NOD_workspace_command', {}), {});
});
