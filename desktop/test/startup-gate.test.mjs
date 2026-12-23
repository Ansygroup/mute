// A cold first launch on Windows showed "Mute could not open" while the app was still opening.
// The chat window loads the engine's own origin, so it can only be created once the engine is
// serving; the gate below is that condition, and the case that broke is the one no screen
// asserted: onboarding not finished, welcome passed, engine still starting.
//
// The gate protects the person from a wrong error. The rescue protects the app from the failure
// that would be worse: a window held back for an engine that then comes up with nothing to open
// it. Both halves are here because either one alone is half a fix.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { pastWelcome, shouldOpenChatWindow } from '../main/startup-gate.mjs';

const desktop = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const serving = {
  enginePreferencesReady: true,
  engineOrigin: 'http://127.0.0.1:4517',
  engineReady: true,
  onboardingCompleted: true,
  welcomePassed: true,
};
// The Windows state: welcome passed, no key, onboarding not finished, engine still starting.
const freshInstall = { ...serving, onboardingCompleted: false, engineReady: false };

test('a passed welcome with the engine still starting does not open chat', () => {
  assert.equal(shouldOpenChatWindow(freshInstall), false);
});

test('a finished onboarding with the engine still starting does not open chat', () => {
  assert.equal(shouldOpenChatWindow({ ...serving, engineReady: false }), false);
});

test('a fresh install that passed welcome opens chat once the engine is ready', () => {
  assert.equal(shouldOpenChatWindow(freshInstall), false, 'held back while the engine starts');
  assert.equal(
    pastWelcome(freshInstall),
    true,
    'the rescue asks the same question of the same profile',
  );
  assert.equal(shouldOpenChatWindow({ ...freshInstall, engineReady: true }), true, 'and opens it');
});

test('a finished onboarding opens chat once the engine is ready', () => {
  assert.equal(shouldOpenChatWindow({ ...serving, engineReady: false }), false);
  assert.equal(shouldOpenChatWindow(serving), true);
});

test('a fresh profile before welcome does not open chat', () => {
  assert.equal(
    shouldOpenChatWindow({ ...serving, onboardingCompleted: false, welcomePassed: false }),
    false,
  );
});

test('an engine that has not bound a port yet does not open chat', () => {
  assert.equal(shouldOpenChatWindow({ ...serving, engineOrigin: '' }), false);
  assert.equal(shouldOpenChatWindow({ ...serving, enginePreferencesReady: false }), false);
});

test('no profile is blocked for good: whatever the gate holds back opens when the engine is up', () => {
  for (const enginePreferencesReady of [true, false])
    for (const engineOrigin of ['http://127.0.0.1:4517', ''])
      for (const onboardingCompleted of [true, false])
        for (const welcomePassed of [true, false]) {
          const profile = {
            enginePreferencesReady,
            engineOrigin,
            onboardingCompleted,
            welcomePassed,
          };
          const heldBack = !shouldOpenChatWindow({ ...profile, engineReady: false });
          if (!heldBack) continue;
          const later = shouldOpenChatWindow({ ...profile, engineReady: true });
          assert.equal(
            later,
            pastWelcome(profile) && Boolean(enginePreferencesReady) && Boolean(engineOrigin),
            `the gate and the rescue disagree for ${JSON.stringify(profile)}`,
          );
        }
});

test('the window is only created through the gate', async () => {
  const source = await readFile(join(desktop, 'main', 'main.mjs'), 'utf8');
  assert.ok(source.includes("from './startup-gate.mjs'"), 'main.mjs imports the gate');
  const show = source.slice(source.indexOf('async function showEngine'));
  const guard = show.slice(0, show.indexOf("showSettings('general', true)"));
  assert.ok(
    guard.includes('shouldOpenChatWindow('),
    'showEngine asks the gate before it opens chat',
  );
  assert.ok(
    !guard.includes('(onboardingCompleted && !engineReady)'),
    'the old condition that let a starting engine through is gone',
  );
});

test('the engine becoming ready opens the window the gate held back', async () => {
  const source = await readFile(join(desktop, 'main', 'main.mjs'), 'utf8');
  const preparation = source.slice(source.indexOf('async function finishEnginePreparation'));
  const body = preparation.slice(0, preparation.indexOf('return status;'));
  const ready = body.indexOf('engineReady = true;');
  const rescue = body.indexOf('pastWelcome({ onboardingCompleted, welcomePassed })');
  const open = body.indexOf('showEngine(', rescue);
  assert.ok(ready > -1, 'preparation marks the engine ready');
  assert.ok(rescue > -1, 'preparation asks the same question the gate asks');
  assert.ok(open > rescue, 'preparation opens the window under that condition');
  assert.ok(ready < open, 'and only after the engine is ready, or the gate would refuse it');
});
