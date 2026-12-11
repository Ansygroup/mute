import assert from 'node:assert/strict';
import test from 'node:test';
import { freeTierChain } from '../src/server/free-tier/providers.ts';
import { matchedRows, rankingFor, rankingSource } from '../src/shared/model-ranking.ts';

// The table is what a published leaderboard says about the models this app can reach. These cases
// Pin the two things that make it safe to read: every reachable model has a row, and a row that is
// Not the same model we serve carries no number that could be mistaken for ours.

test('every model in the free-tier chain has a row in the table', () => {
  const missing = freeTierChain
    .filter((provider) => provider.name !== 'ollama')
    .filter(
      (provider) =>
        rankingFor(provider.name, provider.model).status === 'unknown' &&
        !rankingFor(provider.name, provider.model).note,
    )
    .map((provider) => `${provider.name}/${provider.model}`);
  assert.deepEqual(missing, []);
  // Every chain provider is answered for, whether by a matched row, a variant row or an unknown one.
  for (const provider of freeTierChain) {
    const row = rankingFor(provider.name, provider.model);
    assert.ok(['matched', 'not-a-match', 'unknown'].includes(row.status), provider.name);
  }
});

test('a row that is not the same model carries no number', () => {
  const variant = rankingFor('openrouter', 'meta/muse-ember-1.1:free');
  assert.equal(variant.status, 'not-a-match');
  assert.equal(variant.intelligence, undefined);
  assert.equal(variant.costPerTaskUsd, undefined);
  assert.ok(variant.note);
});

test('a model the leaderboard does not list is unknown, not zero', () => {
  const row = rankingFor('zai', 'glm-4.7-flash');
  assert.equal(row.status, 'unknown');
  assert.equal(row.intelligence, undefined);
  assert.ok(row.note);

  const absent = rankingFor('someone', 'some-model');
  assert.equal(absent.status, 'unknown');
  assert.ok(absent.note);
});

test('only matched rows carry numbers', () => {
  for (const row of matchedRows()) {
    assert.equal(row.status, 'matched');
    assert.equal(typeof row.intelligence, 'number');
  }
});

test('a matched row carries the limits of the match on the row itself', () => {
  const gemini = rankingFor('gemini', 'gemini-flash-lite-latest');
  assert.equal(gemini.status, 'matched');
  assert.ok(gemini.limits?.some((limit) => limit.includes('-latest')));

  const nemotron = rankingFor('nvidia', 'nvidia/nemotron-3.5-lightning-30b-a3b');
  assert.equal(nemotron.status, 'matched');
  assert.ok(nemotron.limits?.some((limit) => limit.includes('size')));
});

test('the source names where the numbers came from and how they were read', () => {
  const source = rankingSource();
  assert.match(source.url, /^https:\/\//);
  assert.match(source.readAt, /^\d{4}-\d{2}-\d{2}T/);
  assert.ok(source.howRead.length > 40);
  assert.equal(source.classesSeparated, false);
  assert.ok(source.classNote.length > 40);
});
