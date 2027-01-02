import assert from 'node:assert/strict';
import { test } from 'node:test';

/**
 * The two signals the face reads but does not own.
 *
 * The microphone is the composer's and the speaker is the audio player's, so the panel cannot see
 * either of them. These cases hold the three ways that could go wrong: a claim that never releases,
 * two claims where one release clears both, and a component that unmounts mid-playback and leaves
 * the face speaking forever.
 */

const { setVoiceSource, clearVoiceSource, readVoiceActivity } =
  await import('../src/web/lib/voice-activity');

test('a claim turns the signal on, and releasing it turns it off', () => {
  setVoiceSource('listening', 'composer', true);
  assert.equal(readVoiceActivity().listening, true);
  setVoiceSource('listening', 'composer', false);
  assert.equal(readVoiceActivity().listening, false);
});

test('two sources do not clear each other', () => {
  setVoiceSource('speaking', 'clip-a', true);
  setVoiceSource('speaking', 'clip-b', true);
  setVoiceSource('speaking', 'clip-a', false);
  assert.equal(readVoiceActivity().speaking, true, 'one clip stopping silenced the other');
  setVoiceSource('speaking', 'clip-b', false);
  assert.equal(readVoiceActivity().speaking, false);
});

test('an unmounting component takes its own claim with it', () => {
  setVoiceSource('speaking', 'clip-a', true);
  clearVoiceSource('clip-a');
  assert.equal(readVoiceActivity().speaking, false);
  setVoiceSource('listening', 'composer', true);
  clearVoiceSource('composer');
  assert.equal(readVoiceActivity().listening, false);
});

test('the two signals are independent', () => {
  setVoiceSource('listening', 'composer', true);
  assert.deepEqual(readVoiceActivity(), { listening: true, speaking: false });
  setVoiceSource('speaking', 'clip-a', true);
  assert.deepEqual(readVoiceActivity(), { listening: true, speaking: true });
  clearVoiceSource('composer');
  clearVoiceSource('clip-a');
  assert.deepEqual(readVoiceActivity(), { listening: false, speaking: false });
});
