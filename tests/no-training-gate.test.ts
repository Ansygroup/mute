import assert from 'node:assert/strict';
import test from 'node:test';
import {
  blockedMessage,
  hasFileContent,
  providerDecision,
  trainsOnPrompts,
} from '../src/shared/no-training.ts';
import { createRouterState, pickRoute, type FreeProvider } from '../src/server/free-tier/router.ts';

const attachment = { role: 'user', content: [{ type: 'image' }, { type: 'text', text: 'look' }] };
const plain = { role: 'user', content: [{ type: 'text', text: 'مرحبا' }] };
const fileResult = { role: 'toolResult', toolName: 'read', content: [{ type: 'text', text: 'x' }] };

test('the endpoints that may train on content are named exactly, not by prefix', () => {
  assert.equal(trainsOnPrompts('https://generativelanguage.googleapis.com/v1beta'), true);
  assert.equal(trainsOnPrompts('https://generativelanguage.googleapis.com/v1beta/openai/'), true);
  assert.equal(trainsOnPrompts('https://openrouter.ai/api/v1'), true);
  assert.equal(trainsOnPrompts('https://api.groq.com/openai/v1'), false);
  assert.equal(
    trainsOnPrompts('https://aiplatform.googleapis.com/v1'),
    false,
    'paid Vertex is not unpaid Gemini',
  );
  assert.equal(
    trainsOnPrompts('https://openrouter.ai.example.com/v1'),
    false,
    'a look-alike host is not OpenRouter',
  );
  assert.equal(trainsOnPrompts(undefined), false);
});

test('file content means an attached file or a result from a file tool', () => {
  assert.equal(hasFileContent([plain]), false, 'a typed message is not file content');
  assert.equal(hasFileContent([attachment]), true);
  assert.equal(hasFileContent([plain, fileResult]), true);
  assert.equal(hasFileContent([]), false);
});

test('a file request does not go to a provider that may train on it', () => {
  const decision = providerDecision('https://generativelanguage.googleapis.com/v1beta', [
    attachment,
  ]);
  assert.equal(decision.allowed, false);
  if (decision.allowed === false) {
    assert.match(decision.reason, /generativelanguage\.googleapis\.com/);
    assert.match(decision.reason, /Groq/);
  }
});

test('the same provider still serves a plain typed message', () => {
  assert.deepEqual(providerDecision('https://generativelanguage.googleapis.com/v1beta', [plain]), {
    allowed: true,
  });
});

test('a provider that does not train keeps file requests', () => {
  assert.deepEqual(providerDecision('https://api.groq.com/openai/v1', [attachment, fileResult]), {
    allowed: true,
  });
});

test('the refusal names the host and says what to switch to', () => {
  const message = blockedMessage('https://openrouter.ai/api/v1');
  assert.match(message, /openrouter\.ai/);
  assert.match(message, /was not sent your files/);
});

test('the default route never picks a provider that may train on content', async () => {
  const { freeTierChain } = await import('../src/server/free-tier/providers.ts');
  process.env.GEMINI_API_KEY = 'gemini-key';
  process.env.GROQ_API_KEY = 'groq-key';
  process.env.OPENROUTER_API_KEY = 'openrouter-key';
  const state = createRouterState();
  const route = pickRoute(freeTierChain, state);
  assert.ok(route, 'the default route still finds a provider');
  assert.equal(route.provider.trainsOnPrompts, undefined, `picked ${route.provider.name}`);
  assert.equal(route.provider.name, 'groq', 'the first no-training keyed provider serves');

  const opted = pickRoute(freeTierChain, createRouterState(), Date.now(), { allowOptIn: true });
  assert.equal(opted?.provider.name, 'gemini', 'an explicit opt-in still reaches Gemini');
  delete process.env.GEMINI_API_KEY;
  delete process.env.GROQ_API_KEY;
  delete process.env.OPENROUTER_API_KEY;
});

test('an opt-in provider is skipped when it is the only one left', () => {
  const optIn: FreeProvider = {
    name: 'trains',
    baseUrl: 'https://openrouter.ai/api/v1',
    model: 'm',
    keyEnv: 'OPENROUTER_API_KEY',
    trainsOnPrompts: true,
    optIn: true,
  };
  process.env.OPENROUTER_API_KEY = 'openrouter-key';
  assert.equal(pickRoute([optIn], createRouterState()), undefined);
  assert.equal(
    pickRoute([optIn], createRouterState(), Date.now(), { allowOptIn: true })?.provider.name,
    'trains',
  );
  delete process.env.OPENROUTER_API_KEY;
});

test('a keyless provider only serves when the owner approved it by name', async () => {
  const { freeTierChain } = await import('../src/server/free-tier/providers.ts');
  const byName = new Map(freeTierChain.map((provider) => [provider.name, provider]));
  assert.equal(byName.get('pollinations')?.optIn, undefined, 'pollinations is approved by name');
  assert.equal(byName.get('freellmapi')?.optIn, true, 'the sidecar forwards to unnamed providers');
  const route = pickRoute(freeTierChain, createRouterState());
  assert.notEqual(route?.provider.name, 'freellmapi');
});

test('owner content routes only to providers with a key and no training', async () => {
  const { freeTierChain } = await import('../src/server/free-tier/providers.ts');
  process.env.GEMINI_API_KEY = 'gemini-key';
  process.env.GROQ_API_KEY = 'groq-key';
  process.env.OPENROUTER_API_KEY = 'openrouter-key';
  const owner = pickRoute(freeTierChain, createRouterState(), Date.now(), {
    ownerContent: true,
    allowOptIn: true,
  });
  assert.equal(owner?.provider.name, 'groq', 'the first keyed, no-training provider serves');
  const general = pickRoute(freeTierChain, createRouterState(), Date.now(), { allowOptIn: true });
  assert.equal(general?.provider.name, 'gemini', 'a request without owner content keeps the order');
  delete process.env.GROQ_API_KEY;
  const withoutGroq = pickRoute(freeTierChain, createRouterState(), Date.now(), {
    ownerContent: true,
    allowOptIn: true,
  });
  assert.notEqual(withoutGroq?.provider.name, 'pollinations', 'a keyless provider is skipped');
  delete process.env.GEMINI_API_KEY;
  delete process.env.OPENROUTER_API_KEY;
});

test('a keyless endpoint is refused a file request at the provider', () => {
  const decision = providerDecision('https://text.pollinations.ai/openai', [attachment]);
  assert.equal(decision.allowed, false);
  if (decision.allowed === false) assert.match(decision.reason, /no key and no account/);
  assert.deepEqual(providerDecision('https://text.pollinations.ai/openai', [plain]), {
    allowed: true,
  });
});
