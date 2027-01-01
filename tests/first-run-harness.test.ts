import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

/*
 * The drive's key step, held to the page it drives.
 *
 * Four harness failures in twelve hours were the same shape: a label the walk expected and a screen
 * that had moved. The last one timed out with "the key form never closed" while the app was fine,
 * and two lanes went looking at the app. A runner is the wrong place to find that out: the class the
 * form carries and the submit control inside it can be read here in milliseconds, so a rename fails
 * this test instead of a forty-minute job.
 */
const harness = readFileSync(
  new URL('../scripts/first-run-chat-windows.mjs', import.meta.url),
  'utf8',
);
const models = readFileSync(new URL('../src/web/components/models.tsx', import.meta.url), 'utf8');
const providers = readFileSync(new URL('../src/shared/models.ts', import.meta.url), 'utf8');

test('the component still draws the form and the submit control the drive looks for', () => {
  assert.match(
    models,
    /className="model-key-form"/,
    'the key form lost the class the drive finds it by',
  );
  assert.match(
    models,
    /<Button type="submit"[\s\S]{0,200}?<\/Button>/,
    'the key form lost its submit control, so the drive has nothing to press',
  );
  assert.match(models, /type="password"/, 'the key form lost its password field');
});

test('the drive finds the form by that class rather than by the words on the screen', () => {
  assert.match(
    harness,
    /form\.model-key-form/,
    'the drive does not select the key form by its class',
  );
  assert.match(
    harness,
    /form\.model-key-form button\[type="submit"\]/,
    'the drive does not submit through the form, so a renamed button would break it again',
  );
  assert.doesNotMatch(
    harness,
    /await browser\.clickText\('Connect'\)/,
    'the drive clicks a button by its label again: that label is "Connect" or "Save key" depending on the provider',
  );
});

test('the drive says what is on the page when the form it expects is not there', () => {
  assert.match(harness, /opened no key form/, 'a missing key form has no message of its own');
  assert.match(harness, /is disabled after the key was typed/, 'a disabled submit is not reported');
  assert.match(harness, /the app refused the key/, 'a refused key is not reported as a refusal');
});

test('the provider the drive picks is still the product’s name for it', () => {
  assert.match(
    providers,
    /google: 'Google Gemini'/,
    'the provider display name moved or was renamed',
  );
  assert.match(harness, /Google Gemini/, 'the drive no longer names the provider it picks');
});

/*
 * Readiness is a state of the window, not a stage name.
 *
 * Run 53108928627 reached `stage=composer` while the page still said "Opening Mute…", and the next
 * step then reported that no Settings control existed on a window that had not been drawn. The drive
 * now observes a painted control before it looks for one, and these assertions keep it that way.
 */
test('the drive waits for a drawn shell instead of trusting the stage it reached', () => {
  assert.match(harness, /const waitForShell = async/, 'the shell observer is gone');
  assert.match(
    harness,
    /getBoundingClientRect\(\)[\s\S]{0,400}?visibility/,
    'the shell observer stopped checking that the control is actually painted',
  );
  assert.match(
    harness,
    /Opening Mute/,
    'the shell observer no longer reads the splash, so a window painting "Opening Mute…" would pass again',
  );
  assert.match(
    harness,
    /the key screen opens Settings > Models[\s\S]{0,400}?await waitForShell\(/,
    'the key-screen step looks for controls before the shell is drawn',
  );
});

test('the drive reports the page it was on when the shell never became usable', () => {
  assert.match(
    harness,
    /the shell never became usable/,
    'a shell that never drew has no message of its own',
  );
});

test('the shell observer takes a painted composer and only falls back to the rail', () => {
  // Run 53113006075 had splash=false, composer=true, settings=false on a live chat shell, and the
  // observer failed the page because it demanded Settings. Settings is a fallback, never a
  // requirement: the step after it reaches the key screen from the composer's own path.
  assert.match(
    harness,
    /const usable = !state\.splash && \(state\.composer \|\|/,
    'the shell observer requires something other than a painted composer again',
  );
  assert.doesNotMatch(
    harness,
    /state\.composer && \(state\.settings/,
    'the shell observer requires the rail again: a live chat shell would fail it',
  );
});

/*
 * The rule, as a test: a step asserts on a state the app reports or a structure the component draws,
 * never on copy a designer can change. Five label-instead-of-state failures in one morning were one
 * bug with five symptoms, so the guard is the absence of copy matching rather than five fixes.
 */
const sections = readFileSync(
  new URL('../src/shared/settings-sections.ts', import.meta.url),
  'utf8',
);
const onboarding = readFileSync(
  new URL('../src/web/pages/onboarding/frame.tsx', import.meta.url),
  'utf8',
);

test('the drive matches no visible copy', () => {
  assert.doesNotMatch(
    harness,
    /browser\.clickText\(/,
    'the drive clicks a control by its words again; use the structure the component draws',
  );
  assert.doesNotMatch(
    harness,
    /browser\.waitForText\(/,
    'the drive waits for a sentence again; wait for the element or the state instead',
  );
});

test('every structure the drive selects is one the components still draw', () => {
  for (const className of ['model-settings', 'model-provider-options', 'model-provider-option'])
    assert.ok(models.includes(className), `models.tsx no longer draws .${className}`);
  // The picker is drawn in models.tsx (ModelPicker), not in model-choices.tsx.
  assert.ok(
    models.includes('model-picker-trigger'),
    'the picker trigger class moved, so the drive finds no picker',
  );
  assert.match(
    onboarding,
    /ob-frame-footer/,
    'the onboarding footer class moved, so the walk presses nothing',
  );
});

test('the section the drive opens is still the path the app publishes', () => {
  assert.match(sections, /path: '\/settings\/models'/, 'the models section path changed');
  assert.match(
    harness,
    /location\.assign\('\/settings\/models'\)/,
    'the drive no longer opens the section by its route',
  );
});

test('the drive reads the app’s own report of a model instead of the sentence about it', () => {
  assert.match(
    harness,
    /configuration\.model/,
    'the drive stopped reading the model the app reports',
  );
  assert.match(
    harness,
    /providerConfigured/,
    'the drive stopped reading whether a provider is configured',
  );
});

test('the one consent label the drive presses is still the component’s', () => {
  // This is the only word the drive presses: the free tier's consent panel is drawn by models.tsx
  // and the button is a label with no structural marker of its own. It is bound here so a rename
  // fails this test rather than a forty-minute run.
  assert.ok(
    models.includes('Enable anyway'),
    'the free-tier consent button was renamed, so the drive presses nothing and the model is never saved',
  );
  assert.match(harness, /Enable anyway/, 'the drive stopped pressing the consent button');
});
