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
  shouldAskForModel,
  stallClock,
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

/*
 * A read that did not come back is not a recogniser that is already here.
 *
 * `input()` answered `ready` on a failed fetch, and `ready` is the one answer that stops the frame
 * posting `/api/speech/prepare` at all - so one failed read at the moment the window opened meant
 * the model was never asked for, and the bar then reported the engine's own `not_downloaded` for as
 * long as anyone cared to watch. Three first-run walks in a row failed that way on 2027-01-01, with
 * the gate open and the engine answering `voice: 'ready'` on the status endpoint.
 */
test('a read that failed says so, and does not stop the ask for the model', async () => {
  const refused = hearWith(() => Promise.reject(new Error('the engine did not answer')));
  assert.deepEqual(await refused.input(), { state: 'unknown' });
  assert.equal(
    shouldAskForModel(await refused.input()),
    true,
    'a read that failed stopped the frame asking for the model',
  );

  const serverError = hearWith(() => Promise.resolve(new Response('nope', { status: 500 })));
  assert.deepEqual(await serverError.input(), { state: 'unknown' });
  assert.equal(shouldAskForModel(await serverError.input()), true);
});

test('the ask is stopped by the recogniser being here and by nothing else', async () => {
  assert.equal(shouldAskForModel({ state: 'ready' }), false);
  assert.equal(shouldAskForModel({ state: 'not_downloaded' }), true);
  assert.equal(shouldAskForModel({ state: 'downloading' }), true);
  assert.equal(shouldAskForModel({ state: 'failed' }), true);
  assert.equal(shouldAskForModel({ state: 'unknown' }), true);
  const ready = hearWith(() => Promise.resolve(jsonResponse({ localInput: { state: 'ready' } })));
  assert.deepEqual(await ready.input(), { state: 'ready' });
  assert.equal(shouldAskForModel(await ready.input()), false);
});

/*
 * And only the engine's own `ready` stops the ask.
 *
 * This test used to assert the opposite - that a readable answer naming a state the page did not
 * know still meant the model was here - which is the same defect as answering `ready` for a read
 * that failed, one state later: a state the server adds is read as "nothing to do" and the download
 * is never requested. The rule is now that an unrecognised state is `unknown`, and the frame asks.
 */
test('a state the page does not recognise is not a recogniser that is here', async () => {
  for (const state of ['preparing', 'queued', 'warming', 'not-downloaded', 'READY'])
    assert.equal(
      shouldAskForModel(
        await hearWith(async () => jsonResponse({ localInput: { state } })).input(),
      ),
      true,
      `${state} stopped the ask for the model`,
    );
  const odd = await hearWith(async () =>
    jsonResponse({ localInput: { state: 'preparing' } }),
  ).input();
  assert.deepEqual(odd, { state: 'unknown' });
});

/*
 * A read that did not come back must not turn into a stall that never happened.
 *
 * The tick returned early on `unknown` and left the stall clock where it was, so when reads resumed
 * `stalledMs` included the whole blind window and a download that never stopped was reported as
 * having stopped for as long as the reads failed.
 */
test('a read that failed restarts the stall clock and does not report a stall', () => {
  const started = { since: 1_000, progress: 20, state: 'downloading' as const };
  // Ten seconds of unreadable polls.
  const blind = stallClock(started, { state: 'unknown' }, 11_000);
  assert.equal(blind.since, 11_000, 'the blind window was left in the stall clock');
  assert.equal(blind.progress, 20, 'what the bar showed was thrown away by a failed read');
  assert.equal(blind.state, 'downloading');
  // The next readable poll, one second later, is not a stall.
  const resumed = stallClock(blind, { state: 'downloading', progress: 21 }, 12_000);
  assert.ok(
    12_000 - resumed.since < 1_500,
    `a download that resumed was reported as stalled for ${12_000 - resumed.since}ms`,
  );
});

test('the stall clock restarts when what is being measured changes, and only then', () => {
  const started = { since: 1_000, progress: 20, state: 'downloading' as const };
  // Nothing changed: the clock keeps running, which is what makes a stall visible at all.
  assert.deepEqual(stallClock(started, { state: 'downloading', progress: 20 }, 5_000), started);
  // The percentage moved: the clock restarts.
  assert.deepEqual(stallClock(started, { state: 'downloading', progress: 21 }, 5_000), {
    since: 5_000,
    progress: 21,
    state: 'downloading',
  });
  // An engine that reports no percentage at all still restarts on a state change.
  assert.deepEqual(
    stallClock({ since: 1_000, state: 'not_downloaded' as const }, { state: 'downloading' }, 5_000),
    { since: 5_000, progress: undefined, state: 'downloading' },
  );
});

/*
 * The two answers the status route gained when `voice` became a claim about a result. Both are
 * mapped deliberately here rather than collapsed: `needs-model` is a build that hears once its
 * recogniser arrives - the state that asks for the download - and `unknown` is a state nobody read.
 */
test('a build whose model has not arrived can still hear, and a disk nobody read is not a no', () => {
  assert.equal(hearStatusFrom({ enabled: true, voice: 'needs-model' }), 'yes');
  assert.equal(hearStatusFrom({ enabled: true, voice: 'unknown' }), 'unreachable');
  // And the two the route already had still read the way they did.
  assert.equal(hearStatusFrom({ enabled: true, voice: 'ready' }), 'yes');
  assert.equal(hearStatusFrom({ enabled: false, voice: 'unavailable' }), 'no');
});
