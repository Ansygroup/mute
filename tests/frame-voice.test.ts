import assert from 'node:assert/strict';
import test from 'node:test';
import {
  joinHeard,
  voiceCanHold,
  voiceCheckingLine,
  voiceHint,
  voiceHold,
  voiceNoThreadLine,
  voiceOffLine,
  voiceSends,
  voiceUnsentLine,
  voiceWorkingLine,
} from '../src/frame/voice.ts';

const idle = {
  thread: true,
  checked: true,
  available: true,
  recording: false,
  sending: false,
  working: false,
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
  const no = { thread: true, checked: false, available: false, sending: false, working: false };
  assert.equal(voiceCanHold(no), false);
  assert.equal(voiceCanHold({ ...no, checked: true }), false);
  assert.equal(voiceCanHold({ ...no, checked: true, available: true, sending: true }), false);
  assert.equal(voiceCanHold({ ...no, checked: true, available: true }), true);
});

test('a hold while a turn is worked on is a stop, and needs no microphone', () => {
  assert.equal(
    voiceHold({ thread: true, checked: true, available: true, sending: false, working: true }),
    'stop',
  );
  // A build that cannot hear can still stop what Mute is doing.
  assert.equal(
    voiceHold({ thread: true, checked: true, available: false, sending: false, working: true }),
    'stop',
  );
  assert.equal(
    voiceHold({ thread: true, checked: true, available: true, sending: false, working: false }),
    'hear',
  );
  assert.equal(
    voiceHold({ thread: true, checked: true, available: false, sending: false, working: false }),
    'none',
  );
  assert.equal(
    voiceHold({ thread: true, checked: false, available: false, sending: false, working: false }),
    'none',
  );
});

test('an address with no conversation offers no hold, and does not blame the microphone', () => {
  assert.equal(
    voiceHold({ thread: false, checked: true, available: true, sending: false, working: false }),
    'none',
  );
  assert.deepEqual(voiceHint({ ...idle, thread: false }), {
    text: voiceNoThreadLine,
    tone: 'quiet',
  });
});

test('the bar says what Mute is doing, and what a hold would do about it', () => {
  assert.deepEqual(voiceHint({ ...idle, working: true }), {
    text: voiceWorkingLine,
    tone: 'hint',
  });
  // Sending a message outranks the turn it just started.
  assert.deepEqual(voiceHint({ ...idle, working: true, sending: true }), {
    text: 'Sending',
    tone: 'hint',
  });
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
