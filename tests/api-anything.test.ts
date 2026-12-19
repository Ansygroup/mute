import assert from 'node:assert/strict';
import test from 'node:test';
import {
  apiAnythingArgs,
  apiAnythingVersion,
  planAfterCall,
} from '../src/server/api-anything/index.ts';

// API Anything is the optional read layer, and two of the owner's rules are enforced here: the
// Process is always read-only, and a drift is incomplete work rather than a retry. Both are
// Asserted on the arguments this build would run and on the plan it would follow, so neither can
// Drift away from the code that ships.

test('every server this build starts is read-only and pinned', () => {
  for (const mode of ['serve', 'mcp'] as const) {
    const argv = apiAnythingArgs(mode);
    assert.ok(argv.includes(`api-anything@${apiAnythingVersion}`), `${mode} is not pinned`);
    assert.ok(argv.includes('--no-learn'), `${mode} does not pass --no-learn`);
    assert.equal(argv.includes('--allow-writes'), false, `${mode} passes --allow-writes`);
    assert.equal(argv.at(-1), '--no-learn', `${mode} leaves --no-learn off the end`);
  }
});

test('setup shares nothing and never signs in', () => {
  const argv = apiAnythingArgs('setup', ['--local-only']);
  assert.ok(argv.includes('--no-share'));
  assert.equal(argv.includes('--local-only'), true);
  for (const refused of ['login', 'import', '--cookies'])
    assert.equal(argv.includes(refused), false);
});

test('a write, a sign-in or a share is refused by name rather than filtered out', () => {
  for (const argument of [
    '--allow-writes',
    '--allow-writes=true',
    'login',
    '--cookies',
    'import',
  ]) {
    assert.throws(
      () => apiAnythingArgs('call', ['hacker-news', 'search', argument]),
      /read-only here/,
      `${argument} was not refused`,
    );
  }
});

test('a call is pinned too, and carries the site and the operation as given', () => {
  assert.deepEqual(apiAnythingArgs('call', ['hacker-news', 'search', 'query=sqlite']), [
    '-y',
    `api-anything@${apiAnythingVersion}`,
    'call',
    'hacker-news',
    'search',
    'query=sqlite',
  ]);
});

test('a drift is a re-learn, not a retry', () => {
  const drift = planAfterCall({ ok: false, class: 'drift', reason: 'the search response changed' });
  assert.equal(drift.kind, 'relearn');
  assert.match(drift.kind === 'relearn' ? drift.reason : '', /changed/);
  // The same words without the drift class are still a drift: the reason is what the site said.
  assert.equal(planAfterCall({ ok: false, reason: 'schema changed' }).kind, 'relearn');
  assert.equal(
    planAfterCall({ ok: false, reason: 'the endpoint is no longer there' }).kind,
    'relearn',
  );
});

test('an answer is an answer, and a plain failure is reported rather than re-learned', () => {
  assert.equal(planAfterCall({ ok: true, class: 'ok' }).kind, 'answer');
  const failed = planAfterCall({ ok: false, class: 'blocked', reason: 'rate limited' });
  assert.equal(failed.kind, 'failed');
  assert.match(failed.kind === 'failed' ? failed.reason : '', /rate limited/);
});
