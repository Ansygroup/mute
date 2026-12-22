import assert from 'node:assert/strict';
import { test } from 'node:test';
import { approvalCardText } from '../src/shared/autonomy.ts';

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
// because a summary is something he has to check against the original and a quote is the original.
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
