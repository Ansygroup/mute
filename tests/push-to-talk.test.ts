import assert from 'node:assert/strict';
import test from 'node:test';
import {
  appendTranscript,
  pushToTalkBlocked,
  pushToTalkError,
  pushToTalkUnavailable,
  pushToTalkWindow,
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
