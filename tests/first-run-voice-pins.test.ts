import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

/*
 * Three pins on the installed-package voice check, in scripts/first-run-voice.mjs.
 *
 * The walk is the only thing that exercises the no-key path at all, and its own correctness was
 * tested only by running it on a Windows runner. Three times in two days a line of it went out of
 * step with the thing it was checking and the PR path stayed green while the check was broken:
 *
 * - the walk reloaded the page after turning the voice gate on and never reopened the composer, so
 *   it waited 20 seconds for a control that was not in the DOM on any build (#298, #299, and every
 *   build before 09420b96d4);
 * - the model-skip assertion still looked for "Continue without a model" after the model step was
 *   redesigned to a "Continue" button on the brain step, so a fresh run on 0.10.31 failed before the
 *   voice half ran (run 380);
 * - the phase allowlist did not name `stall` although the stall phase had a body, so the phase
 *   after a passing fresh run died on its own argument check (run 381).
 *
 * Each pin reads the script's own source rather than a copy of it, and each failure names what is
 * missing so the next person knows what they broke, not only that something changed.
 */
const source = readFileSync(new URL('../scripts/first-run-voice.mjs', import.meta.url), 'utf8');

test('the walk reopens the composer after its reload and before the 20 s wait', () => {
  const reload = source.indexOf('await browser.reload();');
  assert.notEqual(
    reload,
    -1,
    'first-run-voice.mjs no longer reloads after turning the voice gate on, so the walk is no longer reading the page the way a person would',
  );
  const wait = source.indexOf("await waitFor('the no-key voice control'", reload);
  assert.notEqual(
    wait,
    -1,
    'the wait for the no-key voice control is gone from the fresh walk, so nothing checks that the control mounts',
  );
  const opened = source.indexOf('await browser.openComposer();', reload);
  assert.notEqual(
    opened,
    -1,
    'the composer is not reopened after the reload, so a keyless walk waits 20 seconds for a control that is not in the DOM (the resting bar draws no .composer-right and no .record-button)',
  );
  assert.ok(
    opened < wait,
    'the composer is reopened after the wait for the no-key voice control, so the wait still runs against the resting bar where the control is not in the DOM',
  );
});

test('the fresh walk accepts the redesigned model step as the skip it presses', () => {
  const marker = source.indexOf("'Did not exercise the first-run model skip.'");
  assert.notEqual(
    marker,
    -1,
    'the fresh walk no longer asserts that it exercised the first-run model skip, so a walk that never left the model step could pass as if it had',
  );
  const assertion = source.slice(Math.max(0, marker - 800), marker);
  assert.match(
    assertion,
    /continue without a model/i,
    'the model-skip assertion no longer accepts the provider list\'s "Continue without a model" footer, so a fresh run on the old model step fails before the voice half runs',
  );
  assert.match(
    assertion,
    /step === 'brain'/,
    'the model-skip assertion no longer scopes its "Continue" case to the brain step, so a Continue press on any other onboarding step could satisfy it',
  );
  assert.match(
    assertion,
    /\^continue\$/i,
    'the model-skip assertion no longer accepts the redesigned "Start with Zero." step\'s Continue button, so a fresh run on 0.10.31 fails before the voice half runs (run 380)',
  );
});

test('the phase allowlist names every phase the script runs, and says so at import', () => {
  const list = source.match(/const PHASES = \[([^\]]*)\]/);
  assert.ok(
    list,
    'the script no longer declares one PHASES list, so a phase can exist in the body and not in the allowlist',
  );
  const phases = [...list[1].matchAll(/'([a-z-]+)'/g)].map((match) => match[1]);
  for (const phase of ['fresh', 'cached', 'stall', 'open']) {
    assert.ok(
      phases.includes(phase),
      `the phase allowlist refuses "${phase}", so a Windows run reaches it and dies on "Use fresh, cached, stall or open." (run 381 died on stall)`,
    );
  }
  const named = [
    ...new Set([...source.matchAll(/phase === '([a-z-]+)'/g)].map((match) => match[1])),
  ];
  const missing = named.filter((name) => !phases.includes(name));
  assert.deepEqual(
    missing,
    [],
    `the body runs phase(s) ${missing.join(', ')} that the allowlist refuses, so the script dies on its own argument check before that phase can run`,
  );
  assert.match(
    source,
    /namedInBody\.filter\(\(name\) => !PHASES\.includes\(name\)\)/,
    'the script no longer checks its body against PHASES at import, so a phase named in the body and missing from the allowlist only fails at the end of a Windows run',
  );
});
