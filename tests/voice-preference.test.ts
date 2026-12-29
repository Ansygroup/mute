import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { isSpeechVoiceId, speechVoices } from '../src/shared/speech.ts';
import { defaultPreferences, validatePreferences } from '../src/server/preferences.ts';

/*
 * The voice is a settings control the agent may set, and until tonight it could not: the read never
 * named the voices and the guidance never named the field, so a picker existed on the page and no
 * spoken request could move it. These pin the two halves that make it settable: the list the read
 * gives is exactly what the validator accepts, and the guidance says the field exists and where its
 * values come from.
 */
test('every voice the read names is a voice the preference validator accepts', () => {
  assert.ok(speechVoices.length > 0, 'the voice catalog was not read');
  for (const voice of speechVoices) {
    assert.ok(voice.id && voice.name, 'a voice with no id or no name cannot be chosen');
    assert.ok(isSpeechVoiceId(voice.id), `${voice.id} is listed and would be refused`);
  }
  assert.equal(isSpeechVoiceId('invented:voice'), false, 'a made-up id is accepted');
});

test('voice input is off until the owner turns it on, once', () => {
  assert.equal(defaultPreferences.voiceInputEnabled, false);
  assert.deepEqual(validatePreferences({ voiceInputEnabled: true }), { voiceInputEnabled: true });
  assert.throws(() => validatePreferences({ voiceInputEnabled: 'yes' }));
});

test('the guidance says the voice can be set, and that its values come from the read', () => {
  const tools = readFileSync(new URL('../src/runtime/tools.ts', import.meta.url), 'utf8');
  assert.match(tools, /speechVoice \(a voice id from the voices this read lists\)/);
});
