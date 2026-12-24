import assert from 'node:assert/strict';
import test from 'node:test';
import { modelNotice } from '../src/shared/model-notice.ts';

// What the first screen says about the model. One rule decides every branch: say what Mute is
// doing, and ask the owner for something only when nothing else on the screen does.

test('a first run that is setting up its own model asks for nothing', () => {
  for (const phase of ['waiting', 'downloading', 'starting'] as const) {
    const notice = modelNotice({ phase, ready: false });
    assert.ok(notice, phase);
    assert.equal(notice.action, undefined, `${phase} asked the owner for something`);
    assert.match(notice.text, /Mute is/, phase);
  }
  assert.match(
    modelNotice({ phase: 'waiting', ready: false })!.text,
    /setting up a model on this computer/,
  );
});

test('the server’s own words are used when it sends them', () => {
  assert.equal(
    modelNotice({ phase: 'downloading', ready: false, message: 'Downloading 3 of 8 GB.' })?.text,
    'Downloading 3 of 8 GB.',
  );
  assert.equal(
    modelNotice({ phase: 'cannot-run', ready: false, message: 'Needs 16GB, this has 8.' })?.text,
    'Needs 16GB, this has 8.',
  );
});

test('a computer that cannot run one states it, and offers no second way out', () => {
  const cannot = modelNotice({ phase: 'cannot-run', ready: false });
  assert.match(cannot!.text, /cannot run/);
  // The setup card under the composer carries the key or the person's own server.
  assert.equal(cannot?.action, undefined);
});

test('a failure is the one state that offers a retry', () => {
  const failed = modelNotice({ phase: 'failed', ready: false, message: 'The download stopped.' });
  assert.equal(failed?.action, 'reload');
  assert.match(failed!.text, /The download stopped/);
});

test('nothing to say once a model is answering', () => {
  assert.equal(modelNotice({ ready: true }), null);
  assert.equal(modelNotice({ ready: true, phase: 'ready' }), null);
  assert.equal(modelNotice({ ready: true, phase: 'off' }), null);
});

test('a machine with a key that still says waiting is not told a model is being set up', () => {
  // The trap the lane flagged: the download never starts on that machine, so the phase lies on its
  // own. Readiness wins, and there is nothing to say.
  assert.equal(modelNotice({ ready: true, phase: 'waiting' }), null);
});

test('an absent field, or a phase of off, keeps the screen the page already shows', () => {
  // The page renders its setup card whenever no model is ready; adding a line here would be a
  // second way to ask for the same thing.
  assert.equal(modelNotice({ ready: false }), null);
  assert.equal(modelNotice({ ready: false, phase: 'off' }), null);
  assert.equal(modelNotice({ ready: false, phase: 'ready' }), null);
});
