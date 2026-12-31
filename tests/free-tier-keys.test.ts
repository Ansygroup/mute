// A provider key is a secret: sealed at rest, bound to its owner and provider, never logged.
//
// The page that lets the owner enter a key is only safe if what lands on disk cannot be read as a
// key and cannot be moved onto another provider's row. These cases pin both, and pin the read order
// the router depends on: a key entered on the device wins over the environment.

import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import test from 'node:test';
import {
  hydrateProviderKeys,
  keyId,
  openProviderKey,
  providerKey,
  sealProviderKey,
} from '../src/server/free-tier/keys.ts';

test('a sealed key opens only for the owner and provider it was sealed for', () => {
  const key = randomBytes(32);
  const sealed = sealProviderKey(key, 'owner-a', 'groq', 'gsk-secret');
  assert.doesNotMatch(sealed, /gsk-secret/, 'the ciphertext must not carry the key');
  assert.equal(openProviderKey(key, 'owner-a', 'groq', sealed), 'gsk-secret');
  assert.throws(() => openProviderKey(key, 'owner-a', 'gemini', sealed));
  assert.throws(() => openProviderKey(key, 'owner-b', 'groq', sealed));
});

test('a stored key wins over the environment, and the environment still works alone', () => {
  process.env.GROQ_API_KEY = 'from-env';
  hydrateProviderKeys([]);
  assert.equal(providerKey('groq', 'GROQ_API_KEY'), 'from-env');
  hydrateProviderKeys([['groq', 'from-device']]);
  assert.equal(providerKey('groq', 'GROQ_API_KEY'), 'from-device');
  hydrateProviderKeys([]);
  delete process.env.GROQ_API_KEY;
  assert.equal(providerKey('groq', 'GROQ_API_KEY'), undefined);
});

test('a key is identified by a hash, not by itself', () => {
  const id = keyId('gsk-secret');
  assert.equal(id.length, 8);
  assert.doesNotMatch(id, /gsk/);
});
