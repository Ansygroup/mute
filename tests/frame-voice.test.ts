import assert from 'node:assert/strict';
import test from 'node:test';
import {
  joinHeard,
  voiceCanHold,
  voiceCheckingLine,
  voiceHint,
  voiceOffLine,
  voiceSends,
  voiceUnsentLine,
} from '../src/frame/voice.ts';

const idle = {
  checked: true,
  available: true,
  recording: false,
  sending: false,
  text: '',
};

test('heard lines join into one message and never replace what came before', () => {
  assert.equal(joinHeard('', ' hello '), 'hello');
  assert.equal(joinHeard('hello', '  '), 'hello');
  assert.equal(joinHeard('hello', 'there'), 'hello there');
  assert.equal(joinHeard('hello ', 'there'), 'hello there');
});

test('only a non-empty transcript is worth sending', () => {
  assert.equal(voiceSends(''), false);
  assert.equal(voiceSends('   '), false);
  assert.equal(voiceSends('hello'), true);
});

test('the circle invites a hold only once a build that can hear has said so', () => {
  assert.equal(voiceCanHold({ checked: false, available: false, sending: false }), false);
  assert.equal(voiceCanHold({ checked: true, available: false, sending: false }), false);
  assert.equal(voiceCanHold({ checked: true, available: true, sending: true }), false);
  assert.equal(voiceCanHold({ checked: true, available: true, sending: false }), true);
});

test('a build that cannot hear says so, and does not say "hold to talk"', () => {
  const off = voiceHint({ ...idle, available: false });
  assert.deepEqual(off, { text: voiceOffLine, tone: 'quiet' });
  assert.ok(!off.text.includes('Hold to talk'));
});

test('before the status read comes back the bar says it is checking', () => {
  assert.deepEqual(voiceHint({ ...idle, checked: false }), {
    text: voiceCheckingLine,
    tone: 'quiet',
  });
});

test('the bar states what is happening, in one line', () => {
  assert.deepEqual(voiceHint(idle), { text: 'Hold to talk', tone: 'hint' });
  assert.deepEqual(voiceHint({ ...idle, recording: true }), { text: 'Listening', tone: 'hint' });
  assert.deepEqual(voiceHint({ ...idle, sending: true }), { text: 'Sending', tone: 'hint' });
});

test('an error is the line, and it wins over the state underneath it', () => {
  const blocked = 'Microphone access is blocked.';
  assert.deepEqual(voiceHint({ ...idle, recording: true, error: blocked }), {
    text: blocked,
    tone: 'error',
  });
});

test('text that did not send stays and says so', () => {
  assert.deepEqual(voiceHint({ ...idle, text: 'hello' }), {
    text: voiceUnsentLine,
    tone: 'error',
  });
});
