import assert from 'node:assert/strict';
import test from 'node:test';
import { alternativeModel } from '../src/server/composition.ts';

type Effort = 'off' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max';

const choice = (id: string, name = id) => ({ id, name, efforts: ['medium'] as Effort[] });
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
