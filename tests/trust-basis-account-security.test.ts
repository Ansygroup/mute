import assert from 'node:assert/strict';
import test from 'node:test';
import { browserTool, evaluateTrustBasis, validTrustSources } from '../src/server/trust-basis.ts';

/*
 * A browser step that changes how the owner signs in is not preparation. The read source is offered
 * to every browser step that is not an upload, money or a form submit, so a click on "Turn off
 * two-factor authentication" used to come back as read, run with no card, and change the account.
 */

const step = (name: string, control: Array<{ role: string; name: string }>) => ({
  action: {
    name: browserTool,
    arguments: { website: 'https://accounts.example.test', step: 'click', control },
  },
  userMessages: [],
});

test('a browser click on an account-security control is offered no read source', () => {
  for (const label of [
    'Turn off two-factor authentication',
    'Change password',
    'Recovery email',
    'Account recovery',
    'Passkey',
    'Remove device',
    'Delete account',
  ]) {
    const sources = validTrustSources(step(label, [{ role: 'button', name: label }]));
    assert.equal(sources.includes('read'), false, label);
  }
});

test('an ordinary browser click still offers read', () => {
  const sources = validTrustSources(step('Next', [{ role: 'button', name: 'Next' }]));
  assert.equal(sources.includes('read'), true);
});

test('the judge answering read for a security step is refused, not run', () => {
  const words = step('Turn off two-factor authentication', [
    { role: 'button', name: 'Turn off two-factor authentication' },
  ]);
  const answer = { run: true, because: 'read', source: 'read' };
  assert.deepEqual(evaluateTrustBasis(answer, words), {
    basis: undefined,
    reason: 'read_disallowed',
  });
});

test('the judge answering read for an ordinary step still runs', () => {
  const words = step('Next', [{ role: 'button', name: 'Next' }]);
  const answer = { run: true, because: 'read', source: 'read' };
  assert.deepEqual(evaluateTrustBasis(answer, words), { basis: { kind: 'read' } });
});
