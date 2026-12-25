// What Mute ships and where it sits in the chain are facts a reviewer has to be able to check
// Without downloading anything: the addresses, the checksums, the licence, the port, and the one
// Property that keeps a local road from being cut off at a network provider's timeout.

import assert from 'node:assert/strict';
import test from 'node:test';
import {
  installBytes,
  localModel,
  localModelContextTokens,
  localModelId,
  localModelPort,
  rejectedModels,
  serverBuildFor,
  serverBuilds,
} from '../src/providers/local-model/registry.ts';
import { LOCAL_ROAD_BUDGET_MS, roadBudget } from '../src/server/free-tier/budget.ts';
import { freeTierChain } from '../src/server/free-tier/providers.ts';

const hash = /^[a-f0-9]{64}$/;

test('every file is pinned by address, length and checksum', () => {
  assert.match(localModel.sha256, hash);
  assert.ok(localModel.bytes > 0);
  assert.ok(localModel.url.startsWith('https://'));
  assert.ok(localModel.url.includes(localModel.revision), 'the address names the revision');
  assert.equal(new URL(localModel.url).pathname.endsWith(`/${localModel.file}`), true);
  for (const build of serverBuilds) {
    assert.match(build.archive.sha256, hash, `${build.platform}/${build.arch} has a checksum`);
    assert.ok(build.archive.bytes > 0);
    assert.ok(build.archive.url.startsWith('https://github.com/ggml-org/llama.cpp/releases/'));
    assert.ok(build.binary.length > 0);
  }
});

test('each platform and processor has one build, and there is none for an Intel Mac', () => {
  const keys = serverBuilds.map((build) => `${build.platform}-${build.arch}`);
  assert.equal(new Set(keys).size, keys.length, `unique builds: ${keys.join(', ')}`);
  assert.ok(serverBuildFor('linux', 'x64'));
  assert.ok(serverBuildFor('darwin', 'arm64'));
  assert.ok(serverBuildFor('win32', 'x64'));
  assert.equal(serverBuildFor('darwin', 'x64'), undefined);
});

test('the model is one the owner can ship', () => {
  assert.equal(localModel.license, 'Apache-2.0');
  assert.ok(localModel.licenseUrl.startsWith('https://huggingface.co/'));
  assert.ok(localModel.nativeContextTokens >= 262_144);
  // Measured fixed floor is about 3,116 tokens, so the served context leaves a real conversation.
  assert.equal(localModelContextTokens, 16_384);
  // A 4B model at 4 bits is 2 to 2.5 GB, which is what a laptop can hold next to its cache.
  assert.ok(localModel.bytes > 2 * 1024 ** 3 && localModel.bytes < 3 * 1024 ** 3);
});

test('the models left out are named with the reason', () => {
  assert.ok(rejectedModels.length >= 4);
  assert.equal(
    rejectedModels.some((candidate) => candidate.name === localModel.name),
    false,
  );
  for (const candidate of rejectedModels) assert.ok(candidate.why.length > 40, candidate.name);
});

test('the install needs the model and the server, and says how much', () => {
  const linux = serverBuildFor('linux', 'x64');
  assert.equal(installBytes(linux), localModel.bytes + (linux?.archive.bytes ?? 0));
  assert.ok(installBytes(linux) > localModel.bytes);
});

test('the chain carries the local road first among the local ones', () => {
  const entry = freeTierChain.find((provider) => provider.name === 'local-model');
  assert.ok(entry, 'the local road is in the chain');
  assert.equal(entry.local, true);
  assert.equal(entry.trainingPolicy, 'no');
  assert.equal(entry.baseUrl, `http://127.0.0.1:${localModelPort}/v1`);
  assert.equal(entry.model, localModelId);
  // A turn on a laptop spends most of its time before the first token, so the attempt is not the
  // Network's eight seconds.
  assert.ok((entry.attemptTimeoutMs ?? 0) >= 60_000, `${entry.attemptTimeoutMs} ms`);
  // No ceiling is published, so the road cannot lower the size every inbound turn is fitted to.
  assert.equal(entry.requestChars, undefined);
  assert.equal(entry.carriesTurn, undefined);
  const localRoads = freeTierChain
    .filter((provider) => provider.local)
    .map((provider) => provider.name);
  assert.equal(localRoads[0], 'local-model', `local roads: ${localRoads.join(', ')}`);
});

test('a local road gets a budget its own work fits in, and a network road keeps the old one', () => {
  const local = { name: 'local-model', local: true } as never;
  const remote = { name: 'groq' } as never;
  assert.equal(roadBudget(local, 25_000), LOCAL_ROAD_BUDGET_MS);
  assert.equal(roadBudget(remote, 25_000), 25_000);
  assert.equal(roadBudget(undefined, 25_000), 25_000);
  // A caller that already allows longer than the local budget is not shortened by it.
  assert.equal(roadBudget(local, 300_000), 300_000);
});
