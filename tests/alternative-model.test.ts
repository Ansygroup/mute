import assert from 'node:assert/strict';
import test from 'node:test';
import { alternativeModel } from '../src/server/composition.ts';

type Effort = 'off' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max';

const choice = (id: string, name = id) => ({ id, name, efforts: ['medium'] as Effort[] });
// The two shapes the rest of the product already refuses as a stand-in: a model with no effort
// Levels, and one that only speaks audio.
const noEfforts = (id: string, name = id) => ({ ...choice(id, name), efforts: [] as Effort[] });
const audioOnly = (id: string, name = id) => ({ ...choice(id, name), audio: true });
const connection = (id: string, provider: string, models: ReturnType<typeof choice>[]) => ({
  id,
  provider,
  label: provider,
  status: 'connected' as const,
  managed: false,
  models,
});
const pick = (connectionId: string, modelId: string) => ({ connectionId, modelId });

function adapter(
  connections: ReturnType<typeof connection>[],
  selection: { connectionId: string; modelId: string } | null,
  backups: { connectionId: string; modelId: string }[] = [],
  issues: string[] = [],
) {
  return {
    view: () => ({ connections, selection, backups, routes: {}, light: null }),
    issue: ({ connectionId, modelId }: { connectionId: string; modelId: string }) =>
      issues.includes(`${connectionId}/${modelId}`) ? { reason: 'down' } : undefined,
  } as unknown as Parameters<typeof alternativeModel>[0];
}

const google = connection('c-google', 'google', [choice('gemini-4-carbon', 'Gemini 4 Carbon')]);
const groq = connection('c-groq', 'groq', [choice('qwen/qwen3.8-27b', 'Qwen 3.8 27B')]);
const openai = connection('c-openai', 'openai', [choice('gpt-6.1-sol', 'GPT-6.1 Sol')]);
const current = pick('c-google', 'gemini-4-carbon');

test('alternative model: the backup the user chose wins over any other connection', () => {
  const picked = alternativeModel(
    adapter([google, groq, openai], current, [
      pick('c-openai', 'gpt-6.1-sol'),
      pick('c-groq', 'qwen/qwen3.8-27b'),
    ]),
  );
  assert.equal(picked?.connectionId, 'c-openai');
  assert.equal(picked?.modelId, 'gpt-6.1-sol');
  assert.equal(picked?.label, 'OpenAI · GPT-6.1 Sol');
});

test('alternative model: with no backups it keeps the first other connection', () => {
  const picked = alternativeModel(adapter([google, groq, openai], current));
  assert.equal(picked?.connectionId, 'c-groq');
  assert.equal(picked?.modelId, 'qwen/qwen3.8-27b');
});

test('alternative model: a connection that only speaks audio is never offered', () => {
  // The Models page leaves a speech-only provider out of the pickable list
  // (src/web/components/models.tsx:560), so the chat box's notice must not offer one either: a
  // Person could pick it and get no answer back.
  const voice = connection('c-voice', 'elevenlabs', [noEfforts('eleven-v3', 'Eleven v3')]);
  assert.equal(alternativeModel(adapter([google, voice], current)), undefined);
});

test('alternative model: a model that cannot answer text is skipped for one that can', () => {
  const silent = connection('c-silent', 'groq', [noEfforts('no-efforts', 'No efforts')]);
  const speech = connection('c-speech', 'openai', [audioOnly('gpt-audio-1.5', 'GPT Audio 1.5')]);
  const picked = alternativeModel(adapter([google, silent, speech, openai], current));
  assert.equal(picked?.connectionId, 'c-openai');
});

test('alternative model: a chosen backup that cannot answer text is passed over', () => {
  // usableBackups refuses an audio-only choice (src/server/models.ts), so the notice must not
  // Recommend the same choice the chain would skip.
  const speech = connection('c-speech', 'openai', [audioOnly('gpt-audio-1.5', 'GPT Audio 1.5')]);
  const picked = alternativeModel(
    adapter([google, speech, groq], current, [pick('c-speech', 'gpt-audio-1.5')]),
  );
  assert.equal(picked?.connectionId, 'c-groq');
});

test('alternative model: a backup that is the current model, or is down, is skipped', () => {
  const picked = alternativeModel(
    adapter(
      [google, groq, openai],
      current,
      [current, pick('c-openai', 'gpt-6.1-sol')],
      ['c-openai/gpt-6.1-sol'],
    ),
  );
  assert.equal(picked?.connectionId, 'c-groq');
});
