import assert from 'node:assert/strict';
import { test } from 'node:test';
import { blockedSendNotice, noProviderNotice } from '../src/shared/composer-notice.ts';

test('a send with no provider is answered with a line that names the fix', () => {
  const line = blockedSendNotice({ ready: false, hasText: true });
  assert.equal(line, noProviderNotice);
  assert.match(line!, /no model provider is set/);
  assert.match(line!, /Settings > Models/);
  assert.match(line!, /Your text stays here\.$/);
});

test('a send that is allowed, or one with nothing to send, says nothing', () => {
  assert.equal(blockedSendNotice({ ready: true, hasText: true }), undefined);
  assert.equal(blockedSendNotice({ ready: false, hasText: false }), undefined);
});
