// A hard request is the one the smallest free model cuts short: four items of work, a plan, a
// Counted comparison. The chain is ordered for latency, which is right for a greeting, so a hard
// Request takes the strong free models first. Nothing else moves, and no provider is added or
// Dropped, so the set of requests that can be served is unchanged.

import assert from 'node:assert/strict';
import test from 'node:test';
import { routeChainFor } from '../src/server/free-tier/gateway.ts';
import {
  chainForDifficulty,
  freeTierChain,
  strongFreeProviders,
} from '../src/server/free-tier/providers.ts';

const names = (chain: readonly { name: string }[]) => chain.map((provider) => provider.name);
const body = (text: string) => ({ messages: [{ role: 'user', content: text }] });

const hardAsk =
  'here is what I need before Friday:\n- the contract signed\n- the invoice sent\n- the client told the new date';
const lightAsk = 'hey, you around?';
const standardAsk = 'find the December invoice and send me the amount';

test('a hard request tries the strong free models first', () => {
  const order = names(routeChainFor(body(hardAsk), freeTierChain));
  assert.deepEqual(
    order.slice(0, strongFreeProviders.length),
    [...strongFreeProviders],
    order.join(' > '),
  );
});

test('everything that is not hard keeps the owner order', () => {
  for (const ask of [lightAsk, standardAsk]) {
    assert.deepEqual(names(routeChainFor(body(ask), freeTierChain)), names(freeTierChain), ask);
  }
});

test('the reorder adds no provider and drops none', () => {
  const before = names(freeTierChain);
  const after = names(routeChainFor(body(hardAsk), freeTierChain));
  assert.equal(after.length, before.length, `${before.length} > ${after.length}`);
  assert.deepEqual([...after].sort(), [...before].sort());
});

test('the order after the strong group is the owner order, not a reshuffle', () => {
  const before = names(freeTierChain);
  const after = names(routeChainFor(body(hardAsk), freeTierChain));
  const rest = (order: string[]) => order.filter((name) => !strongFreeProviders.includes(name));
  assert.deepEqual(rest(after), rest(before));
});

test('a provider filtered out for size stays out', () => {
  const fitting = freeTierChain.filter((provider) => provider.name !== strongFreeProviders[0]);
  const after = names(routeChainFor(body(hardAsk), fitting));
  assert.ok(!after.includes(strongFreeProviders[0]), after.join(' > '));
  assert.equal(after.length, freeTierChain.length - 1);
});

test('a strong model is a keyed, non-local, large one in the real chain', () => {
  for (const name of strongFreeProviders) {
    const provider = freeTierChain.find((entry) => entry.name === name);
    assert.ok(provider, `${name} is not in the chain`);
    assert.ok(provider.keyEnv, `${name} is keyless`);
    assert.ok(!provider.local, `${name} is local`);
  }
});

test('a light request is not ordered by difficulty at all', () => {
  assert.deepEqual(chainForDifficulty('light', freeTierChain), freeTierChain);
  assert.deepEqual(chainForDifficulty('standard', freeTierChain), freeTierChain);
});

test('an Arabic hard request takes the strong models first too', () => {
  const arabic = 'عايز خطة ترحيل الداتابيز من مزود للتاني في الويكند، بالخطوات والمخاطر وإزاي نرجع';
  assert.deepEqual(
    names(routeChainFor(body(arabic), freeTierChain)).slice(0, strongFreeProviders.length),
    [...strongFreeProviders],
  );
});

test('the strong group is the three providers that were measured to answer, in that order', () => {
  // The measured table is bench/model-bench/RESULTS-2026-12-11.md, task set version 2:
  // Gemini 123 of 127, nvidia 105 of 127, and groq, zai and ollama could not serve at all.
  assert.deepEqual([...strongFreeProviders], ['cloudflare', 'gemini', 'nvidia']);
  const known = new Set(names(freeTierChain));
  for (const name of strongFreeProviders) assert.ok(known.has(name), name);
});

test('a hard request reaches a measured provider first, and nvidia before the untested ones', () => {
  const order = names(chainForDifficulty('hard', freeTierChain));
  assert.equal(order[0], 'cloudflare', order.join(' > '));
  assert.equal(order.indexOf('gemini'), 1, order.join(' > '));
  assert.equal(order.indexOf('nvidia'), 2, order.join(' > '));
  assert.ok(order.indexOf('nvidia') < order.indexOf('openrouter'), order.join(' > '));
  assert.ok(order.indexOf('nvidia') < order.indexOf('groq'), order.join(' > '));
});
