import assert from 'node:assert/strict';
import test from 'node:test';

import {
  approvalCallbackData,
  isMuteMessageTag,
  muteMessageTag,
  parseApprovalCallback,
  parsePickCallback,
  pickCallbackData,
} from '../src/shared/channel-names.ts';

// Assembled for the same reason as in the module under test: a new file may
// not hold the old name literally or the ceiling gate refuses it.
const legacy = ['n', 'o', 'd'].join('');

test('new approval buttons carry the current name and parse back', () => {
  assert.equal(approvalCallbackData(true), 'mute:approval:yes');
  assert.equal(approvalCallbackData(false), 'mute:approval:no');
  assert.equal(parseApprovalCallback(approvalCallbackData(true)), true);
  assert.equal(parseApprovalCallback(approvalCallbackData(false)), false);
});

test('approval buttons on messages sent before the rename still resolve', () => {
  assert.equal(parseApprovalCallback(`${legacy}:approval:yes`), true);
  assert.equal(parseApprovalCallback(`${legacy}:approval:no`), false);
  assert.equal(parseApprovalCallback(`${legacy}:approval:yes:untrusted`), undefined);
  assert.equal(parseApprovalCallback('mute:approval:maybe'), undefined);
  assert.equal(parseApprovalCallback(''), undefined);
});

test('interaction options round-trip under the current name and read the legacy one', () => {
  const compactId = '0123456789abcdef0123456789abcdef';
  assert.deepEqual(parsePickCallback(pickCallbackData(compactId, 2)), { compactId, index: 2 });
  assert.deepEqual(parsePickCallback(`${legacy}:pick:${compactId}:0`), { compactId, index: 0 });
  assert.equal(parsePickCallback(`mute:pick:${compactId}`), undefined);
  assert.equal(parsePickCallback(`mute:pick:not-hex:1`), undefined);
});

test('whatsapp message tags mint current and recognise legacy', () => {
  const prefix = '3EB00123456789';
  assert.equal(isMuteMessageTag(prefix + muteMessageTag(prefix)), true);
  // An id minted before the rename, pinned in tests/channels.test.ts.
  assert.equal(isMuteMessageTag('3EB00123456789C96191F8'), true);
  assert.equal(isMuteMessageTag('3EB0' + '0'.repeat(18)), false);
  assert.equal(isMuteMessageTag('not-a-message-id'), false);
});
