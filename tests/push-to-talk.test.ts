import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import {
  appendTranscript,
  answerableFrom,
  voicePressAction,
  voicePressDisabled,
  dictationUnavailable,
  pushToTalkBlocked,
  pushToTalkBusy,
  pushToTalkError,
  pushToTalkUnavailable,
  pushToTalkWindow,
  voiceButtonMode,
  voiceCannotHear,
} from '../src/web/lib/push-to-talk.ts';

test('a window follows the server window length and never passes the recording', () => {
  assert.deepEqual(pushToTalkWindow(0, 4000, 0), { startMs: 0, endMs: 0 });
  assert.deepEqual(pushToTalkWindow(2500, 4000, 0), { startMs: 0, endMs: 2500 });
  assert.deepEqual(pushToTalkWindow(6000, 4000, 1), { startMs: 4000, endMs: 6000 });
  assert.deepEqual(pushToTalkWindow(9000, 4000, 1), { startMs: 4000, endMs: 8000 });
});

test('transcript text joins the draft and never replaces it', () => {
  assert.equal(appendTranscript('', ' hello there '), 'hello there');
  assert.equal(appendTranscript('Draft line.', 'and this'), 'Draft line. and this');
  assert.equal(appendTranscript('Draft', '   '), 'Draft');
});

test('a refused microphone says the permission is blocked and asks for no retry', () => {
  assert.equal(pushToTalkError({ name: 'NotAllowedError' }), pushToTalkBlocked);
  assert.match(pushToTalkBlocked, /Allow the microphone for this site/);
  assert.equal(pushToTalkError({ name: 'NotFoundError' }), pushToTalkUnavailable);
  assert.equal(
    pushToTalkError({ name: 'AbortError' }),
    'Push to talk stopped: the recording could not be sent.',
  );
});

test('a microphone another app holds is named as that, not as a failed send', () => {
  // The browser does not say which app, so the message says what is known and what to try.
  assert.equal(pushToTalkError({ name: 'NotReadableError' }), pushToTalkBusy);
  assert.equal(pushToTalkError({ name: 'TrackStartError' }), pushToTalkBusy);
  assert.match(pushToTalkBusy, /another app may be using it/);
  assert.match(pushToTalkBusy, /Close the app that is recording/);
  assert.doesNotMatch(
    pushToTalkBusy,
    /could not be sent/,
    'the busy message names a send that never happened',
  );
});

test('a dictate control this machine cannot use says why, and does not blame the person', () => {
  // The server not mounting the transcription route is not a permission and not a missing model
  // the person can fetch; it is the engine, and the message names it.
  assert.match(dictationUnavailable, /on-device speech engine/);
  assert.match(dictationUnavailable, /cannot run here/);
  assert.match(dictationUnavailable, /Type your message instead/);
  assert.doesNotMatch(dictationUnavailable, /microphone|Allow|permission/);
});

test('the one voice control dictates when Mute cannot answer, and records when it can', () => {
  // Two capabilities, one button: with no model, dictation is the only way to speak at all.
  assert.equal(voiceButtonMode({ canAnswer: false }), 'dictate');
  assert.equal(voiceButtonMode({ canAnswer: true }), 'record');
});

test('the composer imports every voice helper it uses from the lib', () => {
  // A name used but not imported is invisible to node --test and to prettier, and only typecheck
  // catches it. It caught exactly this on the honest-failures branch: dictationUnavailable was
  // added to the lib and used in the composer, and the import line was never widened.
  const read = (path: string) => readFileSync(new URL(path, import.meta.url).pathname, 'utf8');
  const composer = read('../src/web/components/composer.tsx');
  const lib = read('../src/web/lib/push-to-talk.ts');
  // `[^}]*` rather than a lazy any-character run: a lazy run would start at the file's first
  // import and swallow every statement up to this one.
  const statement = composer.match(/import \{([^}]*)\} from '\.\.\/lib\/push-to-talk';/);
  assert.ok(statement, 'the composer no longer imports from the voice lib at all');
  const imported = new Set(
    (statement[1] ?? '')
      .split(',')
      .map((name) => name.trim())
      .filter(Boolean),
  );
  const body = composer.replace(statement[0], '');
  const exported = [...lib.matchAll(/export (?:const|function|interface|type) (\w+)/g)].map(
    (match) => match[1]!,
  );
  for (const name of exported) {
    if (!new RegExp(`\\b${name}\\b`).test(body)) continue;
    assert.ok(imported.has(name), `${name} is used in the composer but not imported`);
  }
});

test('the composer shows one voice control, and it is disabled for both halves of the work', () => {
  // A render of the whole composer needs the chat page, its data and a model, so the wiring is
  // Checked where it lives, the way the browser-proxy wiring already is. What this catches is the
  // Defect the installed Windows run found: a second control gated on the chat model, and a
  // Recording button that did not know a dictation session was open.
  const composer = readFileSync(
    new URL('../src/web/components/composer.tsx', import.meta.url).pathname,
    'utf8',
  );
  assert.doesNotMatch(
    composer,
    /<PushToTalk\b/,
    'a second voice control is rendered beside the recorder',
  );
  assert.match(
    composer,
    /voiceButtonMode\(\{ canAnswer: answerable \}\)/,
    'the mode is not decided by whether Mute can answer',
  );
  assert.doesNotMatch(
    composer,
    /modelReady/,
    'the composer still has a prop named for a model rather than for an answer',
  );
  assert.match(
    composer,
    /voiceMode === 'dictate'/,
    'the dictation half is not rendered from the mode',
  );
  assert.match(
    composer,
    /const microphoneDisabled =[^;]*dictation\.recording/s,
    'the recording button does not stop while a dictation session is open',
  );
  /*
   * The download belongs to the frame, not to this component.
   *
   * It used to be an effect here, and it was dead on every screen where the composer is collapsed -
   * which is every first-run screen, because the chat page renders the composer only inside
   * `composerOpen`. The frame draws the bar and polls the download, so the frame asks for it.
   */
  assert.doesNotMatch(
    composer,
    /onDevicePreparation/,
    'the composer prepares the recogniser on mount again, which is dead while it is collapsed',
  );
  const shell = readFileSync(new URL('../src/frame/shell.tsx', import.meta.url).pathname, 'utf8');
  assert.match(
    shell,
    /if \(answer === 'yes'\) void prepare\(\);/,
    'nothing asks for the on-device model when the build can hear',
  );
  assert.match(
    composer,
    /preparingOnDeviceSpeech \? 'Preparing on-device speech'/,
    'a download the person did not ask for is not described as their audio message',
  );
  // A disabled dictate control carries its reason where a person meets it: the description screen
  // readers announce, and the title a mouse rests on. Silence is the defect this holds shut.
  assert.match(
    composer,
    /dictation\.availability === 'unavailable'[\s\S]{0,120}dictationUnavailable/,
    'the disabled dictate control does not say why it is disabled',
  );
  assert.match(composer, /title=\{[\s\S]{0,80}dictationUnavailable/);
});

test('a build that is switched off is not a build that is deaf', () => {
  // The status answer carries both: whether a hold would do anything, and why. Only the second
  // question decides whether the composer opens by itself.
  assert.equal(voiceCannotHear({ enabled: false, voice: 'unavailable' }), true);
  assert.equal(voiceCannotHear({ enabled: false, voice: 'off' }), false);
  assert.equal(voiceCannotHear({ enabled: false, voice: 'setup' }), false);
  assert.equal(voiceCannotHear({ enabled: true, voice: 'ready' }), false);
  // An older server answers with one field, and there `enabled: false` still means deaf.
  assert.equal(voiceCannotHear({ enabled: false }), true);
  assert.equal(voiceCannotHear({ enabled: true }), false);
  // A read that has not landed, or one without the field, changes nothing.
  assert.equal(voiceCannotHear(null), false);
  assert.equal(voiceCannotHear(undefined), false);
  assert.equal(voiceCannotHear({}), false);
});

test('a keyless install that says it can hear is offered dictation, not the recorder', () => {
  /*
   * The installed Windows run 52843757049 (#298): the gate was ok, hearing was enabled and ready,
   * and the composer drew the recorder. The walk waits 20 seconds for the dictate control and it
   * was never there, because `llmReady` is true on a keyless install - turnCanStart counts
   * not-installed as carrying - and that was the value choosing between the two jobs of the one
   * button. This is a state rather than a slow render: no timeout can make it appear.
   */
  const keyless = { providerConfigured: false, localModelPhase: 'not-installed' };
  assert.equal(
    answerableFrom(keyless),
    false,
    'a keyless install with nothing installed can answer nothing',
  );
  assert.equal(voiceButtonMode({ canAnswer: answerableFrom(keyless) }), 'dictate');
  // An owner's own provider answers, and so does a local model that has actually reached ready.
  assert.equal(
    voiceButtonMode({ canAnswer: answerableFrom({ providerConfigured: true }) }),
    'record',
  );
  assert.equal(
    voiceButtonMode({ canAnswer: answerableFrom({ localModelPhase: 'ready' }) }),
    'record',
  );
  // A state that does not say whether a provider is configured keeps the recorder it had.
  assert.equal(answerableFrom({ localModelPhase: 'not-installed' }), true);
});

test('the chat page asks whether Mute can answer, and never whether llmReady is set', () => {
  /*
   * The wiring the Windows run was missing. `ready` on the composer stays the gate's question -
   * may this message go - and `canAnswer` is the voice control's question. If the two are ever fed
   * from the same flag again, this fails here instead of on a Windows runner.
   */
  const page = readFileSync(new URL('../src/web/pages/chat.tsx', import.meta.url).pathname, 'utf8');
  assert.match(
    page,
    /const answerable = answerableFrom\(\{/,
    'the page does not ask the lib whether anything can answer',
  );
  assert.match(
    page,
    /answerable=\{answerable\}/,
    'the composer is not told whether Mute can answer',
  );
  assert.doesNotMatch(
    page,
    /answerable=\{state\.configuration\.llmReady\}/,
    'llmReady is not the answer to whether Mute can answer',
  );
  assert.doesNotMatch(page, /modelReady=/, 'the old name is back, so it can be fed llmReady again');
});

test('the voice control prepares while the model is not here yet, in both of its states', () => {
  /*
   * Two walks, one state apart. Walk 6 found `controlDisabled: true` with the model absent; walk 7
   * found the same sentence with the model downloading, because only `not_downloaded` had been
   * exempted. `downloading` is exactly when a press is most useful - it is the press that asks the
   * engine to prepare - so both states are `prepare`, and neither is disabled.
   */
  for (const state of ['not_downloaded', 'downloading'] as const) {
    assert.equal(
      voicePressAction({ available: false, state }),
      'prepare',
      `${state} must ask the engine to prepare`,
    );
    assert.equal(
      voicePressDisabled({ available: false, state }),
      false,
      `${state} must not disable the control`,
    );
  }
  assert.equal(voicePressAction({ available: true, state: 'ready' }), 'start');
  assert.equal(voicePressDisabled({ available: true, state: 'ready' }), false);
});

test('a control that could do nothing at all is the only one that is disabled', () => {
  // The engine said it failed: pressing would do nothing, so the control is off.
  assert.equal(voicePressAction({ available: false, state: 'failed' }), 'none');
  assert.equal(voicePressDisabled({ available: false, state: 'failed' }), true);
  /*
   * And a status that carries no `localInput` is not that case. The build the walk runs against
   * does not send the field, so `undefined` is the ordinary answer there; refusing the press on it
   * disabled the only control that asks the engine to fetch the recogniser, which is what run
   * 53247649132 reported as `The record control is disabled on a fresh profile with no model
   * ("Hold to dictate")`.
   */
  assert.equal(voicePressAction({ available: false }), 'prepare');
  assert.equal(voicePressDisabled({ available: false }), false);
  // And the ordinary reasons: not on screen, or already recording.
  assert.equal(voicePressDisabled({ available: true, state: 'ready', inactive: true }), true);
  assert.equal(voicePressDisabled({ available: true, state: 'ready', busy: true }), true);
});
