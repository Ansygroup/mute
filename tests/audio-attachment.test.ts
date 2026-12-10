import assert from 'node:assert/strict';
import test from 'node:test';

import { workspaceAttachments } from '../src/runtime/prompt.ts';

const file = (overrides: Record<string, unknown>) =>
  ({
    path: '/workspace/thread/voice.mp3',
    mimeType: 'audio/mpeg',
    ...overrides,
  }) as never;

test('an audio file with no transcript tells the model why, so the reply can say it', () => {
  const [described] = workspaceAttachments(
    [file({ transcriptError: 'no speech-to-text is set up on this device' })],
    new Set<string>(),
  ) as Array<Record<string, unknown>>;
  assert.equal(described?.audioNotTranscribed, 'no speech-to-text is set up on this device');
  assert.equal(described?.transcript, undefined);
});

test('an audio file that was transcribed carries the transcript and no failure note', () => {
  const [described] = workspaceAttachments(
    [file({ transcript: 'صباح الخير' })],
    new Set<string>(),
  ) as Array<Record<string, unknown>>;
  assert.equal(described?.transcript, 'صباح الخير');
  assert.equal(described?.audioNotTranscribed, undefined);
});
