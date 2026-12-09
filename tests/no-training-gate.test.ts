import assert from 'node:assert/strict';
import test from 'node:test';
import Fastify from 'fastify';
import {
  createRouterState,
  pickRoute as rawPickRoute,
  type FreeProvider,
} from '../src/server/free-tier/router.ts';
import { registerFreeTierGateway } from '../src/server/free-tier/gateway.ts';
import { freeTierChain } from '../src/server/free-tier/providers.ts';
import { isFreeTierBaseUrl } from '../src/shared/free-tier.ts';

// The owner decided on 2026-12-09: "خليها بتدرّب على البيانات، ما يهمني. أي برنامج أي حد
// يديك API، يتدرّب ما يتدرّب، مش مهم" (let it train on the data, I don't care; any program
// That gives you an API, training or not, doesn't matter). The training gate that used to
// Live here is gone, so these tests hold the new rule: every configured provider serves any
// Content, and the one thing still closed is a secret reaching a prompt.

const pickRoute = (
  chain: Parameters<typeof rawPickRoute>[0],
  state: Parameters<typeof rawPickRoute>[1],
  now?: number,
) => rawPickRoute(chain, state, now, {});

const keyless: FreeProvider = {
  name: 'keyless',
  baseUrl: 'http://a',
  model: 'a-1',
  trainingPolicy: 'no',
};
const mayTrain: FreeProvider = {
  name: 'may-train',
  baseUrl: 'http://t',
  model: 't-1',
  keyEnv: 'T_KEY',
  trainingPolicy: 'yes',
  optIn: true,
};
const noTraining: FreeProvider = {
  name: 'no-training',
  baseUrl: 'http://n',
  model: 'n-1',
  keyEnv: 'N_KEY',
  trainingPolicy: 'no',
};

test('owner content is served by a provider with no key', () => {
  const route = pickRoute([keyless], createRouterState());
  assert.equal(route?.provider.name, 'keyless');
});

test('a provider that may train on content is not skipped', () => {
  process.env.T_KEY = 'train-key';
  const route = pickRoute([mayTrain], createRouterState());
  assert.equal(route?.provider.name, 'may-train');
  delete process.env.T_KEY;
});

test('the chain still puts the no-training provider first when it is listed first', () => {
  process.env.T_KEY = 'train-key';
  process.env.N_KEY = 'plain-key';
  const route = pickRoute([noTraining, mayTrain], createRouterState());
  assert.equal(route?.provider.name, 'no-training');
  delete process.env.T_KEY;
  delete process.env.N_KEY;
});

test('NVIDIA NIM is in the chain and its endpoint is a free-tier endpoint', () => {
  const nvidia = freeTierChain.find((provider) => provider.name === 'nvidia');
  assert.ok(nvidia);
  assert.equal(nvidia.baseUrl, 'https://integrate.api.nvidia.com/v1');
  assert.equal(nvidia.keyEnv, 'NVIDIA_API_KEY');
  assert.equal(isFreeTierBaseUrl(nvidia.baseUrl), true);
  // A reasoning model with thinking on spends its whole budget before any content, so the
  // Entry turns thinking off for every request rather than trusting a caller to do it.
  assert.deepEqual(nvidia.requestExtras, { chat_template_kwargs: { enable_thinking: false } });
});

test('a slug that answers with no content is not in the default route', () => {
  // `liquid/lfm-3-1.7b:free` was fast and empty: 40 completion tokens, all reasoning, content
  // Null. It stays out of the chain until a budget that reaches a real reply is measured.
  const models = freeTierChain.map((provider) => provider.model);
  assert.equal(models.includes('liquid/lfm-3-1.7b:free'), false);
  assert.ok(models.includes('meta/muse-ember-1.1:free'));
});

test('no provider entry carries a training gate any more', () => {
  for (const provider of freeTierChain) {
    assert.equal('ownerContent' in provider, false, provider.name);
    assert.equal('optIn' in provider, false, provider.name);
  }
});

test('a provider key is sent as a header and never lands in the prompt', async () => {
  process.env.N_KEY = 'plain-key-value-1234567890';
  let seen: { body: string; authorization: string | null } | undefined;
  const fetchFn = (async (_url: string, init: RequestInit) => {
    const headers = new Headers(init.headers);
    seen = { body: String(init.body ?? ''), authorization: headers.get('authorization') };
    return new Response(JSON.stringify({ choices: [{ message: { content: 'ok' } }] }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  }) as unknown as typeof fetch;
  const app = Fastify();
  const handle = registerFreeTierGateway(app, { chain: [noTraining], fetchFn, probe: false });
  const res = await app.inject({
    method: 'POST',
    url: '/v1/free-tier/chat/completions',
    payload: { model: 'mute', messages: [{ role: 'user', content: 'hello' }] },
  });
  assert.equal(res.statusCode, 200);
  assert.ok(seen);
  assert.equal(seen.body.includes('plain-key-value-1234567890'), false);
  assert.equal(seen.authorization?.includes('plain-key-value-1234567890'), true);
  handle.close();
  delete process.env.N_KEY;
});
