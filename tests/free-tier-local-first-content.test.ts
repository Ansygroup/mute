// The first-character window belongs to the road, not to the network.
//
// Eight seconds is right for a provider on the other side of a wire: a reply whose first word lands
// later cannot fit inside the turn's budget, so the road is dead and the chain moves on. A model on
// the owner's own computer is the one road where that arithmetic does not hold. It is already
// allowed 180 s for the turn (`LOCAL_ROAD_BUDGET_MS`), so it cannot be called dead at eight.
//
// Measured 2027-01-01 on a clean Windows install of 0.10.30: the first turn's calls to the bundled
// model took 8.7 s, 10.4 s, 27.7 s and 49.2 s. The 49.2 s one is the eight-second window plus about
// 41 s before the response headers arrived, which the road was never given credit for.

import assert from 'node:assert/strict';
import test from 'node:test';
import {
  LOCAL_FIRST_CONTENT_MS,
  LOCAL_ROAD_BUDGET_MS,
  firstContentMsFor,
  roadBudget,
} from '../src/server/free-tier/budget.ts';
import type { FreeProvider } from '../src/server/free-tier/router.ts';

const local = {
  name: 'local-model',
  baseUrl: 'http://127.0.0.1:8642/v1',
  model: 'mute-local-4b',
  trainingPolicy: 'no',
  local: true,
} as FreeProvider;

const network = {
  name: 'groq',
  baseUrl: 'https://api.groq.com/openai/v1',
  model: 'qwen',
  keyEnv: 'GROQ_API_KEY',
  trainingPolicy: 'no',
} as FreeProvider;

test('a model on this computer gets the longer window, a network road keeps the short one', () => {
  assert.equal(firstContentMsFor(local, 8_000), LOCAL_FIRST_CONTENT_MS);
  assert.equal(firstContentMsFor(network, 8_000), 8_000);
  assert.equal(firstContentMsFor(undefined, 8_000), 8_000);
});

test('the window stays inside the road’s own request budget', () => {
  assert.ok(LOCAL_FIRST_CONTENT_MS < roadBudget(local, 25_000));
  assert.equal(roadBudget(local, 25_000), LOCAL_ROAD_BUDGET_MS);
  assert.equal(roadBudget(network, 25_000), 25_000);
});
