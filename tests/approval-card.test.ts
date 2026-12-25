import assert from 'node:assert/strict';
import { test } from 'node:test';
import { approvalCardText, cardPayload } from '../src/shared/autonomy.ts';

// The owner answers from the card alone.
// It has to say what Mute wants to do, to what, and until when, in words he can refuse on.
// No ids, no hashes.

// The same instant is 22:15 in Cairo.
const expires = Date.UTC(2026, 11, 16, 20, 15);

test('the card names the tool, the target and the expiry in plain words', () => {
  const text = approvalCardText({
    tool: 'send_message',
    target: 'telegram:owner',
    expiresAt: expires,
    timeZone: 'Africa/Cairo',
  });
  assert.match(text, /send_message/);
  assert.match(text, /telegram:owner/);
  assert.match(text, /22:15/);
  // Nothing that is only meaningful to the machine.
  assert.doesNotMatch(text, /[0-9a-f]{8}-[0-9a-f]{4}/i);
  assert.doesNotMatch(text, /approval/i);
});

test('the card says what refusing means: nothing runs', () => {
  const text = approvalCardText({
    tool: 'share_file',
    target: 'path=/workspace/report.pdf',
    expiresAt: expires,
    timeZone: 'Africa/Cairo',
  });
  assert.match(text, /nothing runs|will not run/i);
});

// A task the owner started asks about one step of it. The card quotes the sentence he wrote,
// Because a summary is something he has to check against the original and a quote is the original.
test('the card quotes the sentence that started the work', () => {
  const text = approvalCardText({
    tool: 'manage_apps',
    target: 'service=gmail',
    expiresAt: expires,
    timeZone: 'Africa/Cairo',
    quote: 'connect my Gmail and send the weekly summary from it',
  });
  assert.match(text, /You asked: "connect my Gmail and send the weekly summary from it"/);
  assert.match(text, /Is this inside that\?/);
  assert.match(text, /22:15/);
});

test('a long sentence is cut at a word and says where it was cut', () => {
  const long = `${'prepare the invoices '.repeat(20)}and send them`;
  const text = approvalCardText({
    tool: 'send_message',
    target: 'to=ana@example.com',
    expiresAt: expires,
    timeZone: 'Africa/Cairo',
    quote: long,
  });
  assert.match(text, /\.\.\."/);
  assert.doesNotMatch(text, /send them"/);
  const quoted = text.slice(text.indexOf('You asked: "') + 12, text.indexOf('...'));
  assert.equal(long.startsWith(quoted), true);
});

test('a card with no sentence to quote reads as it did before', () => {
  const text = approvalCardText({
    tool: 'share_file',
    target: 'path=/workspace/report.pdf',
    expiresAt: expires,
    timeZone: 'Africa/Cairo',
  });
  assert.doesNotMatch(text, /You asked/);
});

// A yes is given to a payload, so the card has to carry the payload. The store binds the digest;
// the owner cannot read a digest, and a card that names only the tool teaches him to press yes.
test('the card carries what the call would send, not only its name', () => {
  const text = approvalCardText({
    tool: 'send_message',
    target: 'to=telegram:owner',
    expiresAt: expires,
    timeZone: 'Africa/Cairo',
    payload: cardPayload({ to: 'telegram:owner', text: 'the report is ready' }),
  });
  assert.match(text, /It would carry text: the report is ready\./);
});

test('two payloads on one tool and one target do not read as the same card', () => {
  const card = (args: Record<string, unknown>) =>
    approvalCardText({
      tool: 'send_message',
      target: 'to=telegram:owner',
      expiresAt: expires,
      timeZone: 'Africa/Cairo',
      payload: cardPayload(args),
    });
  const shown = card({ to: 'telegram:owner', text: 'the report is ready' });
  const other = card({ to: 'telegram:owner', text: 'send the invoice instead' });
  assert.notEqual(shown, other);
  assert.doesNotMatch(shown, /send the invoice/);
});

test('a command is on the card, on one line, cut at a word', () => {
  const payload = cardPayload({ command: `echo one\necho two ${'x'.repeat(200)}` });
  assert.ok(payload);
  assert.match(payload, /^command: echo one echo two /);
  assert.doesNotMatch(payload, /\n/);
  assert.match(payload, /\.\.\.$/);
});

test('a call that carries no content reads as it did before', () => {
  assert.equal(cardPayload({ action: { click: { x: 1, y: 2 } }, pid: 4 }), undefined);
  const text = approvalCardText({
    tool: 'desktop_act',
    target: 'click on your screen, in Safari',
    expiresAt: expires,
    timeZone: 'Africa/Cairo',
  });
  assert.doesNotMatch(text, /It would carry/);
});

// A desktop act carries what it types under its one action key, so the search goes one level in:
// a card that said "type on your screen" without the words would be the same hole again.
test('a typed step carries the words, even when they sit inside the action', () => {
  const payload = cardPayload({
    action: { type: { ref: '@s8f3k2p9:e12', text: 'send the invoice' } },
  });
  assert.equal(payload, 'text: send the invoice');
});

test('a step that carries no words still shows nothing', () => {
  assert.equal(cardPayload({ action: { click: { x: 0.5, y: 0.25 } } }), undefined);
});

// A call that cannot be undone says so, and only that call does: a warning on every card is
// decoration, and decoration is what people learn to click through.
test('a card for a call that cannot be undone says so', () => {
  const text = approvalCardText({
    tool: 'apps',
    target: 'tool=GMAIL_MESSAGES_DELETE',
    expiresAt: expires,
    timeZone: 'Africa/Cairo',
    irreversible: true,
  });
  assert.match(text, /This cannot be undone\./);
});

test('a card for a call that can be undone says nothing of the sort', () => {
  const text = approvalCardText({
    tool: 'apps',
    target: 'tool=GMAIL_MESSAGES_GET',
    expiresAt: expires,
    timeZone: 'Africa/Cairo',
  });
  assert.doesNotMatch(text, /cannot be undone/);
});

test('a command card says what it will run, and never the tool that runs it', () => {
  const text = approvalCardText({
    tool: 'NOD_workspace_command',
    target: 'rm -rf build',
    expiresAt: expires,
    timeZone: 'Africa/Cairo',
  });
  // The line is the thing being approved, and it is shown whole.
  assert.match(text, /Mute wants to run this command: rm -rf build/);
  assert.match(text, /22:15/);
  // The tool's name is Mute's own vocabulary, and the old product name lives in it.
  assert.doesNotMatch(text, /NOD/i);
  assert.doesNotMatch(text, /workspace_command/);
});
