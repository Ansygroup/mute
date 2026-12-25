import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  blockedSendNotice,
  modelPreparingNotice,
  noProviderNotice,
} from '../src/shared/composer-notice.ts';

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

// The screen that said both things at once: the page announced "Mute is setting up a model on this
// computer" while the composer refused with "no model provider is set, open Settings > Models". The
// composer now reads the same phase the page does, so the window where the road is coming says so
// and asks for nothing.
test('a send refused while Mute is setting up its own model says so, and asks for nothing', () => {
  for (const phase of ['waiting', 'downloading', 'starting']) {
    const line = blockedSendNotice({ ready: false, hasText: true, local: { phase } });
    assert.equal(line, modelPreparingNotice, phase);
    assert.match(line!, /setting up its own model/);
    assert.doesNotMatch(line!, /Settings > Models/, phase);
    assert.match(line!, /text stays here/, phase);
  }
});

test('a send refused with no road and none coming still names the fix', () => {
  for (const local of [
    undefined,
    {},
    { phase: 'off' },
    { phase: 'cannot-run' },
    { phase: 'failed' },
  ]) {
    const line = blockedSendNotice({ ready: false, hasText: true, local });
    assert.equal(line, noProviderNotice, JSON.stringify(local));
  }
});
