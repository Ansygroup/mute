import assert from 'node:assert/strict';
import test from 'node:test';
import {
  browserUserAgent,
  freePlanBlocked,
  freeTierChain,
} from '../src/server/free-tier/providers.ts';

// The two free plans state their own rules, and a call that ignores one fails with a 403 the chain
// Then reports as a provider fault. Groq refuses a client that is not a browser, and the Workers AI
// Free plan refuses a list of models. Both are held here, against the shipped chain.

test('the providers that refuse a non-browser client are marked, and the rest are not', () => {
  const marked = freeTierChain
    .filter((provider) => provider.browserUserAgent === true)
    .map(({ name }) => name);
  assert.deepEqual(marked, ['groq', 'groq-20b'], `marked: ${marked.join(', ')}`);
});

test('the user agent is a browser one, not a runtime one', () => {
  assert.match(browserUserAgent, /^Mozilla\/5\.0 /);
  assert.match(browserUserAgent, /Chrome\//);
  assert.equal(/node|python|axios|undici/i.test(browserUserAgent), false);
});

test('a model the free plan refuses is recognised, and one it serves is not', () => {
  for (const model of [
    '@cf/moonshotai/kimi-k2.6',
    '@cf/moonshotai/kimi-k2.7-code',
    '@cf/zai-org/glm-5.2',
    '@cf/zai-org/glm-5.3-flash',
    '@cf/deepseek-ai/deepseek-v4-flash-0731',
    '@cf/deepseek-ai/deepseek-v4.1-flash',
    '@cf/deepseek-ai/deepseek-v4-pro-0813',
    '@cf/something/inkling-2-small',
  ])
    assert.equal(freePlanBlocked(model), true, `${model} is not recognised as blocked`);
  assert.equal(freePlanBlocked('@cf/openai/gpt-oss-120b'), false);
  assert.equal(freePlanBlocked('openai/gpt-oss-20b'), false);
});

test('nothing in the shipped chain is routed to a blocked model', () => {
  for (const provider of freeTierChain)
    assert.equal(
      freePlanBlocked(provider.model),
      false,
      `${provider.name} routes to a blocked model: ${provider.model}`,
    );
});
