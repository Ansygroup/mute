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
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  createComputerTrigger,
  pastWelcome,
  shouldOpenChatWindow,
  welcomeTransferStep,
} from '../main/startup-gate.mjs';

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

// The handoff out of Welcome has two halves arriving in the same second on a first install: the
// person's Get started reaching disk, and the engine finishing its preparation. Either can win, and
// the 0.10.28 release showed what losing looks like - the window stayed on "Mute is running on your
// computer." with no onward control. Both orders are asserted here because a fix that only handles
// the one that happens to be faster is not a fix.
const welcomeHalf = {
  enginePreferencesReady: true,
  onboardingCompleted: false,
  welcomePassed: false,
};

test('engine ready before the choice is saved waits, then transfers when the save lands', () => {
  assert.equal(
    welcomeTransferStep({ ...welcomeHalf, welcomeContinued: false }),
    'wait',
    'the engine is up but the choice is not on disk yet',
  );
  assert.equal(
    welcomeTransferStep({ ...welcomeHalf, welcomeContinued: true }),
    'transfer',
    'the save is the second arrival, and it asks the same question',
  );
});

test('the choice saved before the engine is ready waits, then transfers when the engine is up', () => {
  assert.equal(
    welcomeTransferStep({ ...welcomeHalf, enginePreferencesReady: false, welcomeContinued: true }),
    'wait',
    'the choice is on disk but the engine is not serving yet',
  );
  assert.equal(
    welcomeTransferStep({ ...welcomeHalf, welcomeContinued: true }),
    'transfer',
    'the engine is the second arrival, and it asks the same question',
  );
});

test('a handoff that already happened is not run twice', () => {
  assert.equal(
    welcomeTransferStep({ ...welcomeHalf, welcomeContinued: true, welcomePassed: true }),
    'done',
  );
  assert.equal(
    welcomeTransferStep({ ...welcomeHalf, welcomeContinued: true, onboardingCompleted: true }),
    'done',
  );
});

// The tests above prove the decision table; none of them can prove that both arrivals ask the
// question. A regression that deletes the save-side call leaves every test above green and puts a
// first install back on the dead screen, which is the failure 0.10.28 shipped, so the two call sites
// are asserted by name in the main process rather than assumed from the unit.
test('both arrivals ask the handoff question', () => {
  const source = readFileSync(join(desktop, 'main', 'main.mjs'), 'utf8');
  const body = (name) => {
    const at = source.indexOf(`async function ${name}(`);
    assert.ok(at >= 0, `${name} is in the main process`);
    const next = source.indexOf('\nasync function ', at + 1);
    return source.slice(at, next === -1 ? source.length : next);
  };
  assert.match(
    body('finishEnginePreparation'),
    /transferWelcome\(\)/,
    'the engine asks when it finishes preparing',
  );
  const save = body('saveRendererSettings');
  assert.match(save, /welcome\?\.continued === true/, 'the save side asks for a continued choice');
  assert.match(save, /transferWelcome\(\)/, 'and asks the handoff question when it lands second');
});

// When the private computer starts. It is not on the launch path any more: the 0.10.30 first run
// spent 108.6 s preparing it while the chat window opened at 14.6 s, and the download ran beside the
// engine's own start. Two signals start it, and neither competes with a turn being answered: a tool
// that reached for the computer, and the first turn finishing. A turn starting is deliberately not
// one of them, because preparing 3 GB then moves the contention from the window to the answer.
const tick = () => new Promise((resolve) => setImmediate(resolve));

function trigger() {
  const created = createComputerTrigger();
  const answers = [];
  void created.wanted.then((reason) => answers.push(reason));
  return { created, answers };
}

test('a launch on its own never starts the computer', async () => {
  const { answers } = trigger();
  await tick();
  assert.deepEqual(answers, [], 'no tool has reached for it and no turn has finished');
});

test('a tool reaching for the computer is what starts it', async () => {
  const { created, answers } = trigger();
  created.need();
  await tick();
  assert.deepEqual(answers, ['need'], 'the person is already waiting on that tool');
  assert.equal(created.reason, 'need');
});

test('the first turn finishing starts it when nothing reached for it', async () => {
  const { created, answers } = trigger();
  created.idle();
  await tick();
  assert.deepEqual(answers, ['idle'], 'the answer is delivered and the window is the person again');
  assert.equal(created.reason, 'idle');
});

test('the first answer is the only one', async () => {
  const { created, answers } = trigger();
  created.need();
  await tick();
  created.idle();
  await tick();
  assert.deepEqual(answers, ['need'], 'a turn finishing later changes nothing');
});
