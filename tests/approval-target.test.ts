// What a stored target says, pinned to the strings rows already hold.
//
// The app branch of actionTarget used to read approvalContent().fields, the same fields the card
// shows, so a field added to a card moved every stored target and every earlier-actions ledger
// entry with it. That is not hypothetical: the account line reached a target as Unknown. The target
// now reads its own keys, and the strings below are the ones the old mapping produced, taken from
// its output before the change. An edit to either list shows up here instead of in rows that nobody
// re-reads.
import assert from 'node:assert/strict';
import test from 'node:test';
import { actionTarget } from '../src/server/action-presentation.ts';

const cases: Array<{ action: string; args: Record<string, unknown>; target: string | undefined }> =
  [
    {
      action: 'GMAIL_SEND_EMAIL',
      args: {
        connectionId: 'c1',
        recipient_email: 'a@example.test',
        subject: 'Hello',
        body: 'Body',
        is_html: false,
      },
      target: 'a@example.test · Hello',
    },
    {
      // The order the groups are joined in, and that every recipient of a group stays in it.
      action: 'GMAIL_SEND_EMAIL',
      args: {
        connectionId: 'c1',
        recipient_email: 'a@example.test',
        extra_recipients: ['b@example.test', 'c@example.test'],
        cc: ['d@example.test'],
        bcc: ['e@example.test'],
        subject: 'Hello there',
        body: '<p>hi</p>',
        is_html: true,
      },
      target:
        'a@example.test, b@example.test, c@example.test · d@example.test · e@example.test · Hello there',
    },
    { action: 'SLACK_SEND_MESSAGE', args: { channel: 'C0123', text: 'hello' }, target: 'C0123' },
    {
      action: 'SLACK_SEND_MESSAGE',
      args: { channel: 'C0123', subject: 'Hello' },
      target: 'C0123 · Hello',
    },
    {
      action: 'NOD_workspace_command',
      args: { command: '  git status  ', cwd: '/tmp' },
      target: 'git status',
    },
    { action: 'NOD_workspace_command', args: { command: '   ' }, target: undefined },
    {
      // A connected call's payload is not a target: naming one would guess what the call does.
      action: 'CONNECTED_HTTP',
      args: { recipient_email: 'a@example.test', subject: 'Hello' },
      target: undefined,
    },
    {
      action: 'mcp__slack__send_message',
      args: { channel: 'C0123' },
      target: undefined,
    },
    {
      // A page names nothing in a target today; this records that, so a change to it is deliberate.
      action: 'NOTION_CREATE_PAGE',
      args: { parent_id: 'p1', title: 'Notes' },
      target: undefined,
    },
    {
      // A target is cut at 300 characters, as every stored one already is.
      action: 'GMAIL_SEND_EMAIL',
      args: { subject: 'z'.repeat(700) },
      target: 'z'.repeat(300),
    },
  ];

test('a target is the string the row was written with', () => {
  for (const { action, args, target } of cases)
    assert.equal(actionTarget(action, args), target, `${action} ${JSON.stringify(args)}`);
});

/*
 * The defect this mapping closes: the account line was a card field, and the target read card
 * fields. What the confirmation recorded belongs to the card, and the target must not move with it.
 */
test('what the confirmation recorded does not reach the target', () => {
  const args = { recipient_email: 'a@example.test', subject: 'Hello' };
  assert.equal(
    actionTarget('GMAIL_SEND_EMAIL', args, {
      account: { name: 'Gmail', identity: 'a@example.test' },
      verifiedBinding: 'binding-1',
    }),
    actionTarget('GMAIL_SEND_EMAIL', args),
  );
});
