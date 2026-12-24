import assert from 'node:assert/strict';
import test from 'node:test';
import { localWorkspaceCost, localWorkspaceRefusal } from '../src/shared/local-workspace.ts';

/*
 * MUTE_WORKSPACE=local is the one path that runs commands as plain processes of the app: the app's
 * user, every file it can read, the host's network. "Nothing sets it" is not a safety property, so a
 * packaged build cannot reach it and a source build has to ask twice.
 */

test('a build that did not ask for the local path is never refused', () => {
  assert.equal(localWorkspaceRefusal({}), undefined);
  assert.equal(localWorkspaceRefusal({ MUTE_WORKSPACE: 'container' }), undefined);
});

test('the mode alone is not enough', () => {
  const refusal = localWorkspaceRefusal({ MUTE_WORKSPACE: 'local' });
  assert.ok(refusal);
  assert.match(refusal, /MUTE_DEV_WORKSPACE=1/);
});

test('a production build refuses the local path even when both flags are set', () => {
  const refusal = localWorkspaceRefusal({
    MUTE_WORKSPACE: 'local',
    MUTE_DEV_WORKSPACE: '1',
    NODE_ENV: 'production',
  });
  assert.ok(refusal);
  assert.match(refusal, /production/);
});

test('a source build that asks twice is allowed', () => {
  assert.equal(
    localWorkspaceRefusal({ MUTE_WORKSPACE: 'local', MUTE_DEV_WORKSPACE: '1' }),
    undefined,
  );
});

test('every refusal names what the local path gives up, not that it is unavailable', () => {
  const sentences = [
    localWorkspaceRefusal({ MUTE_WORKSPACE: 'local' }),
    localWorkspaceRefusal({
      MUTE_WORKSPACE: 'local',
      MUTE_DEV_WORKSPACE: '1',
      NODE_ENV: 'production',
    }),
  ];
  for (const sentence of sentences) {
    assert.ok(sentence);
    assert.ok(sentence.includes(localWorkspaceCost), sentence);
    assert.match(sentence, /database files/);
    assert.match(sentence, /memory vault/);
    assert.match(sentence, /host\u2019s network/);
    assert.ok(!/not available|unavailable/i.test(sentence), sentence);
  }
});
