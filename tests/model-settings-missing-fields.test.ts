import assert from 'node:assert/strict';
import test from 'node:test';

/*
 * A model connection saved before a field existed has the key missing, not empty. The settings
 * object is typed with every field required, so `settings.workspaceId.trim()` reads as safe and
 * throws `Cannot read properties of undefined (reading 'trim')` on that stored shape - the TypeError
 * that left the settings page blank on 1 January with no console entry, no `window.onerror` and no
 * unhandled rejection. These call the same functions with the fields absent.
 */

const missing = { model: '' } as unknown as Parameters<
  typeof import('../src/web/hooks/use-models.ts').keySettingsReady
>[1];

test('a settings object with the newer fields absent does not throw while it is read', async () => {
  const { keyConnection, keySettingsReady } = await import('../src/web/hooks/use-models.ts');
  for (const provider of [
    'openai',
    'anthropic',
    'azure',
    'amazon-bedrock',
    'cloudflare-workers-ai',
    'cloudflare-ai-gateway',
  ] as const) {
    assert.doesNotThrow(() => keySettingsReady(provider, missing), provider);
    assert.doesNotThrow(() => keyConnection(provider, 'sk-test', missing), provider);
  }
  // And the answers are still the ones the fields being empty would give.
  assert.equal(keySettingsReady('azure', missing), false);
  assert.equal(keySettingsReady('cloudflare-ai-gateway', missing), false);
  assert.equal(keySettingsReady('openai', missing), true);
  assert.deepEqual(keyConnection('openai', 'sk-test', missing), {
    provider: 'openai',
    key: 'sk-test',
  });
});
