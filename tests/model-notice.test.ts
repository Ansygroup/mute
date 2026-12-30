import assert from 'node:assert/strict';
import test from 'node:test';
import { modelNotice, modelSetupCard } from '../src/shared/model-notice.ts';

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
  // The server's words come first and the way out follows them: a specific reason plus what to do
  // beats either one alone, and the message is never replaced by a generic sentence.
  const cannot = modelNotice({
    phase: 'cannot-run',
    ready: false,
    message: 'Needs 16GB, this has 8.',
  });
  assert.match(cannot!.text, /^Needs 16GB, this has 8\. Add a key/);
});

test('a computer that cannot run one states it, names the key, and offers no second way out', () => {
  const cannot = modelNotice({ phase: 'cannot-run', ready: false });
  assert.match(cannot!.text, /cannot run/);
  // The composer stays, so the line has to say what to do rather than only what is wrong.
  assert.match(cannot!.text, /will not be answered/);
  assert.match(cannot!.text, /Add a key, which takes about a minute, and Mute can reply\./);
  // The setup card under the composer carries the key or the person's own server.
  assert.equal(cannot?.action, undefined);
});

test('the key is named only when nothing is answering', () => {
  // Every state where the app is doing what it said it would do stays a statement of the work.
  for (const phase of ['waiting', 'downloading', 'starting', 'loading'] as const)
    assert.doesNotMatch(modelNotice({ phase, ready: false })!.text, /Add a key/, phase);
  // And a machine that answers is told nothing at all, key or no key.
  assert.equal(modelNotice({ ready: true, phase: 'cannot-run' }), null);
  assert.equal(modelNotice({ ready: true }), null);
});

test('the card on an unkeyed first screen says what will happen and names the key', () => {
  const card = modelSetupCard({ phase: 'cannot-run' });
  assert.match(card.title, /cannot answer on this computer yet/);
  assert.match(card.note!, /will not be answered/);
  assert.match(card.note!, /Add a key, which takes about a minute, and Mute can reply\./);
  // The way in is still offered: the composer stays and the card carries the choice.
  assert.equal(card.action, true);
  // A server message is kept, and the way out follows it.
  const reasoned = modelSetupCard({ phase: 'cannot-run', message: 'Needs 16GB, this has 8.' });
  assert.match(reasoned.note!, /^Needs 16GB, this has 8\. A message sent now/);
});

test('the key is named only when nothing can answer, never while the app is working', () => {
  for (const phase of ['waiting', 'downloading', 'starting', 'loading'] as const) {
    const card = modelSetupCard({ phase });
    assert.doesNotMatch(`${card.title} ${card.note ?? ''}`, /Add a key/, phase);
    assert.equal(card.action, false, phase);
  }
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

test('the setup card asks for nothing while Mute is setting up its own model', () => {
  for (const phase of ['waiting', 'downloading', 'starting'] as const) {
    const card = modelSetupCard({ phase });
    assert.equal(card.action, false, `${phase} still asked for a key`);
    assert.match(card.title, /on this computer/, phase);
  }
  // Nothing here names a duration: a guess becomes a lie on a slow connection.
  for (const phase of ['waiting', 'downloading', 'starting'] as const) {
    const card = modelSetupCard({ phase });
    assert.doesNotMatch(`${card.title} ${card.note ?? ''}`, /minute|second|about \d/i, phase);
  }
});

test('the setup card still offers the key when there is no model coming', () => {
  assert.equal(modelSetupCard({}).action, true);
  assert.match(modelSetupCard({}).title, /Choose a model/);
  assert.equal(modelSetupCard({ reconnect: true }).action, true);
  assert.match(modelSetupCard({ reconnect: true }).title, /Reconnect/);
});

test('a download says how much, when the server says, and never how long', () => {
  const card = modelSetupCard({ phase: 'downloading', downloadBytes: 2_900_000_000 });
  assert.match(card.note ?? '', /2\.9 GB/);
  assert.doesNotMatch(card.note ?? '', /minute|second/i);
  // The server's own words win when it sends them: that is where a step or a count belongs.
  assert.equal(
    modelSetupCard({ phase: 'downloading', message: 'Downloading 3 of 8 GB.' }).note,
    'Downloading 3 of 8 GB.',
  );
});
