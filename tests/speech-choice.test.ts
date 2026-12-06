// A saved voice must never cost someone a reply. When the service behind a
// Saved voice was disconnected, or the key was never added, the choice used to
// Land on that provider anyway and the reply failed with "Audio could not be
// Generated". The local voice speaks instead, so the player always has sound.

import assert from 'node:assert/strict';
import test from 'node:test';
import { chooseSpeechProvider } from '../src/server/speech.ts';
import type { SpeechProvider } from '../src/ports/speech.ts';

function provider(id: string, configured: boolean, calls: string[] = []): SpeechProvider {
  return {
    id,
    configured,
    voices: [],
    async synthesize(text: string) {
      calls.push(`${id}:${text}`);
      return { bytes: Buffer.from(id), mimeType: 'audio/wav' };
    },
    async transcribe() {
      return '';
    },
  } as unknown as SpeechProvider;
}

test('a saved voice whose provider is disconnected falls back to the local voice', () => {
  const calls: string[] = [];
  const local = provider('local', true, calls);
  const choices = {
    local,
    openai: provider('openai', false, calls),
    openrouter: provider('openrouter', false, calls),
    elevenlabs: provider('elevenlabs', false, calls),
  };
  const chosen = chooseSpeechProvider(choices, 'openai:alloy');
  assert.equal(chosen.provider, local);
  // The dead provider's voice must not travel with the request either.
  assert.equal(chosen.honorVoice, false);
});

test('a saved voice is honored while its provider is set up', () => {
  const calls: string[] = [];
  const openai = provider('openai', true, calls);
  const choices = {
    local: provider('local', true, calls),
    openai,
    openrouter: provider('openrouter', true, calls),
    elevenlabs: provider('elevenlabs', false, calls),
  };
  const chosen = chooseSpeechProvider(choices, 'openai:alloy');
  assert.equal(chosen.provider, openai);
  assert.equal(chosen.honorVoice, true);
});

test('with no saved voice the local voice speaks, even with a paid provider set up', () => {
  const choices = {
    local: provider('local', true),
    openai: provider('openai', true),
    openrouter: provider('openrouter', true),
    elevenlabs: provider('elevenlabs', true),
  };
  assert.equal(chooseSpeechProvider(choices).provider.id, 'local');
  assert.equal(chooseSpeechProvider(choices, 'local:ar-msa').provider.id, 'local');
});
