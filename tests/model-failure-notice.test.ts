import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { modelFailureNotice, modelSetupCard } from '../src/shared/model-notice.ts';
import { firstScreenStart } from '../src/shared/onboarding-model.ts';

/*
 * What a reply that carries a model failure is allowed to say.
 *
 * The card under such a reply used to be drawn from `llmReady`, which is true on a keyless install
 * because `turnCanStart` counts `not-installed` as carrying. So a person with no model at all was
 * shown a provider's refusal - a sentence about something that broke when the truth was that
 * nothing had been set up. These cases pin the three answers: describe a failure only where a model
 * could have answered, point at the way in where nothing could, and say neither while Mute is
 * setting up its own model.
 */

test('a keyless install is offered the way in, not a failure it never had', () => {
  // `off` is the keyless machine with nothing installed. There is no `not-installed` phase on this
  // tree, and a case that constructs one is a case written against a type that does not exist.
  const notice = modelFailureNotice({ answerable: false, phase: 'off' });
  assert.deepEqual(notice, { kind: 'setup', title: firstScreenStart.title });
});

test('a computer that cannot run the model is told that, not asked to turn it on', () => {
  const notice = modelFailureNotice({ answerable: false, phase: 'cannot-run' });
  assert.equal(notice.kind, 'setup');
  assert.match(
    notice.kind === 'setup' ? (notice.note ?? '') : '',
    /cannot run on this machine/,
    'a machine that cannot run it was given the sentence for a machine that has not set one up',
  );
});

test('a local road that failed gets the failure and the way in', () => {
  // `failed` means Mute's own model did not start. Something was attempted and broke, so the
  // person gets what failed and the way out of it, not one or the other.
  const notice = modelFailureNotice({ answerable: false, phase: 'failed' });
  assert.deepEqual(notice, {
    kind: 'failure-and-setup',
    title: firstScreenStart.title,
  });
});

test('a keyless machine with nothing installed is offered the way in, not silence', () => {
  // `not-installed` is reported as `waiting` on the wire (`localModelReport`), and this branch is
  // only reached when nothing can answer - so `waiting` here is the keyless first run, and the
  // silent branch would have made the whole fix a no-op on the one machine it exists for.
  assert.deepEqual(modelFailureNotice({ answerable: false, phase: 'waiting' }), {
    kind: 'setup',
    title: firstScreenStart.title,
  });
});

test('setting up is not stuck: neither sentence until setup finishes', () => {
  for (const phase of ['downloading', 'starting', 'loading'] as const) {
    assert.deepEqual(
      modelFailureNotice({ answerable: false, phase }),
      { kind: 'quiet' },
      `${phase} asked for a key while it was already working`,
    );
  }
});

test('a model that can answer has its failure described', () => {
  assert.deepEqual(modelFailureNotice({ answerable: true, phase: 'off' }), { kind: 'failure' });
  // Readiness wins over the phase: a machine with a key carries `waiting` for ever because its
  // download never starts, and its provider failures are real.
  assert.deepEqual(modelFailureNotice({ answerable: true, phase: 'waiting' }), {
    kind: 'failure',
  });
});

test('the way in is the setup card\u2019s own sentence, not a second voice', () => {
  for (const phase of ['cannot-run', 'failed', 'off', 'waiting', undefined] as const) {
    const notice = modelFailureNotice({ answerable: false, phase });
    if (notice.kind !== 'setup' && notice.kind !== 'failure-and-setup')
      assert.fail(`${phase} was given no way in at all`);
    // The first screen says "Start with Mute's model" on a first run, so the pointer under a reply
    // says exactly that. A reconnect already knows which model it wants and keeps its own heading.
    assert.equal(
      notice.title,
      firstScreenStart.title,
      `the pointer for ${phase} does not use the first screen's own title`,
    );
  }
  const reconnect = modelFailureNotice({ answerable: false, phase: 'off', reconnect: true });
  assert.ok(reconnect.kind === 'setup' || reconnect.kind === 'failure-and-setup');
  assert.equal(
    reconnect.title,
    modelSetupCard({ phase: 'off', reconnect: true }).title,
    'a reconnect lost its own heading',
  );
});

test('a reconnect is named as a reconnect, in the card\u2019s words', () => {
  const notice = modelFailureNotice({ answerable: false, phase: 'off', reconnect: true });
  assert.deepEqual(notice, { kind: 'setup', title: 'Reconnect your model to keep chatting' });
});

test('the chat page decides this from whether Mute can answer, not from llmReady', () => {
  // The wiring the defect lived in: `modelConfigured={state.configuration.llmReady}` was true on a
  // keyless install, so the bubble described a failure to someone with nothing to fail. If the two
  // are ever fed from the same flag again, this fails here rather than on a Windows runner.
  const read = (path: string) => readFileSync(new URL(path, import.meta.url).pathname, 'utf8');
  const page = read('../src/web/pages/chat.tsx');
  assert.match(
    page,
    /modelFailureNotice=\{modelFailureNotice\(\{\s*answerable,/,
    'the page does not decide this from whether anything can answer',
  );
  assert.doesNotMatch(
    page,
    /modelConfigured=\{state\.configuration\.llmReady\}/,
    'llmReady is being read as "a model was configured" again',
  );
  const bubble = read('../src/web/components/message.tsx');
  assert.doesNotMatch(bubble, /modelConfigured/, 'the old prop is back on the bubble');
});
