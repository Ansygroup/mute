import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createHear,
  encodeAudio,
  hearBlocked,
  hearError,
  hearFailed,
  hearStatusFrom,
  hearUnavailable,
  hearWindow,
} from '../src/frame/hear.ts';

test('a window follows the server window length and never passes the recording', () => {
  assert.deepEqual(hearWindow(0, 4000, 0), { startMs: 0, endMs: 0 });
  assert.deepEqual(hearWindow(2500, 4000, 0), { startMs: 0, endMs: 2500 });
  assert.deepEqual(hearWindow(6000, 4000, 1), { startMs: 4000, endMs: 6000 });
  assert.deepEqual(hearWindow(9000, 4000, 1), { startMs: 4000, endMs: 8000 });
  assert.deepEqual(hearWindow(9000, 4000, -3), { startMs: 0, endMs: 4000 });
});

test('audio goes over the wire as base64 of the bytes themselves', () => {
  const bytes = new Uint8Array([104, 105]).buffer;
  assert.equal(encodeAudio(bytes), 'aGk=');
  assert.equal(encodeAudio(new Uint8Array([]).buffer), '');
});

test('voice input off and setup are the owner answer, not a build that cannot hear', () => {
  assert.equal(hearStatusFrom({ enabled: false, voice: 'off' }), 'off');
  assert.equal(hearStatusFrom({ enabled: false, voice: 'setup' }), 'setup');
  assert.equal(hearStatusFrom({ enabled: true, voice: 'ready' }), 'yes');
  assert.equal(hearStatusFrom({ enabled: false, voice: 'unavailable' }), 'no');
  assert.equal(hearStatusFrom({ enabled: true }), 'yes');
  assert.equal(hearStatusFrom({ enabled: false }), 'no');
  assert.equal(hearStatusFrom(null), 'unreachable');
  assert.equal(hearStatusFrom({}), 'unreachable');
});

test('a microphone failure is said in the words the owner can act on', () => {
  assert.equal(hearError({ name: 'NotAllowedError' }), hearBlocked);
  assert.equal(hearError({ name: 'SecurityError' }), hearBlocked);
  assert.equal(hearError({ name: 'NotFoundError' }), hearUnavailable);
  assert.equal(hearError({ name: 'OverconstrainedError' }), hearUnavailable);
  assert.equal(hearError(new Error('the session would not open')), hearFailed);
  assert.equal(hearError(undefined), hearFailed);
});

/*
 * A prepare that did not reach the engine is not a download in progress.
 *
 * It used to answer `true` for a refusal and for a rejection, so the bar claimed "Getting the voice
 * ready" with nothing behind it, forever, and nothing anywhere said why - which is exactly how the
 * first Windows walk reported a bar that never moved while the recogniser was never fetched.
 */
function hearWith(answer: (url: string) => Promise<Response>) {
  return createHear(((url: string) => answer(url)) as unknown as typeof fetch);
}

const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

test('a refused prepare is a failure, not a started download', async () => {
  const hear = hearWith(async () => jsonResponse({ error: 'not now' }, 500));
  assert.deepEqual(await hear.prepare(), {
    state: 'failed',
    status: 500,
    message: 'not now',
    said: 'not now',
  });
});

test("the engine's own sentence is carried, because a consent refusal is actionable", async () => {
  const hear = hearWith(async () =>
    jsonResponse(
      { error: 'Voice input is off. Turn it on in Settings, Voice and audio, then try again.' },
      403,
    ),
  );
  const answer = await hear.prepare();
  assert.equal(answer.state, 'failed');
  assert.equal(answer.status, 403);
  assert.equal(
    answer.said,
    'Voice input is off. Turn it on in Settings, Voice and audio, then try again.',
    'the bar shows this verbatim',
  );
});

test('a prepare that never reached the engine is a failure, not a started download', async () => {
  const hear = hearWith(async () => {
    throw new Error('connection reset');
  });
  const answer = await hear.prepare();
  assert.equal(answer.state, 'failed');
  assert.match(answer.message ?? '', /did not reach the engine: connection reset/);
});

test('the engine answering with a recogniser state is a started download', async () => {
  const hear = hearWith(async () => jsonResponse({ localInput: { state: 'downloading' } }));
  assert.deepEqual(await hear.prepare(), { state: 'started' });
});

test('the engine answering that nothing needs preparing is idle, not started', async () => {
  const hear = hearWith(async () => jsonResponse({}));
  assert.deepEqual(await hear.prepare(), { state: 'idle' });
});
