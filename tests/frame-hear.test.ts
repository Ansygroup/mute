import assert from 'node:assert/strict';
import test from 'node:test';
import {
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
