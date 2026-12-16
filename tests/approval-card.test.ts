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
