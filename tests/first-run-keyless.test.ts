import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const { keylessProblem, keylessSummary, FREE_TIER_CONNECTION_ID } =
  (await import('../scripts/lib/first-run-keyless.mjs')) as {
    keylessProblem: (models: unknown) => string | null;
    keylessSummary: (models: unknown, configuration: unknown) => string;
    FREE_TIER_CONNECTION_ID: string;
  };

const free = {
  id: FREE_TIER_CONNECTION_ID,
  provider: 'compatible',
  label: 'Free tier',
};

// The three keyless states the product actually reaches. The first two were each asserted by a
// version of this check that then went red on a healthy install; this list is why the rule is the
// connection list and not the configuration.
test('a profile with no connections at all is keyless', () => {
  assert.equal(keylessProblem({ connections: [] }), null);
});

// tests/free-tier-access.test.ts:23-25: a chosen free tier reports provider 'compatible', and the
// free row is a connection with the fixed id 'free-tier'. This is the case the review gate named.
test('a profile whose only connection is the free row is keyless, even though it says compatible', () => {
  assert.equal(keylessProblem({ connections: [free] }), null);
});

test('a free row built for a ready local model is still keyless', () => {
  assert.equal(
    keylessProblem({
      connections: [{ ...free, provider: 'compatible', models: [{ id: 'local' }] }],
    }),
    null,
  );
});

test("a connection of the owner's own is refused, and the message names it", () => {
  const problem = keylessProblem({
    connections: [free, { id: '9d1f', provider: 'openai', label: 'Work' }],
  });
  assert.match(String(problem), /Expected no AI provider of the owner's own/);
  assert.match(String(problem), /"9d1f" \(openai\)/);
  assert.doesNotMatch(String(problem), /free-tier/);
});

test('a list the app did not return is refused rather than read as keyless', () => {
  assert.match(String(keylessProblem(null)), /returned no connection list/);
  assert.match(String(keylessProblem({})), /returned no connection list/);
});

test('the line records what the app said without asserting it', () => {
  assert.equal(
    keylessSummary({ connections: [free] }, { provider: 'compatible', llmReady: true }),
    'keyless path: connections free-tier; provider compatible, llmReady true (recorded, not asserted)',
  );
  assert.equal(
    keylessSummary({ connections: [] }, { provider: 'unconfigured', llmReady: false }),
    'keyless path: connections none; provider unconfigured, llmReady false (recorded, not asserted)',
  );
});

// The unit cases prove the rule; this proves the check uses it. Without it the module could be right
// and the installed-voice job could still assert the old flag.
test('the voice check asks about connections, not the readiness flag or the provider', () => {
  const harness = readFileSync('scripts/first-run-voice.mjs', 'utf8');
  assert.match(harness, /keylessProblem\(models\)/);
  assert.match(harness, /fetch\('\/api\/models'\)/);
  assert.doesNotMatch(harness, /Expected no chat model configured/);
  assert.doesNotMatch(harness, /keylessProblem\(configuration\)/);
});
