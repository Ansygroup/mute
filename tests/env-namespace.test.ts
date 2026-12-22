import assert from 'node:assert/strict';
import test from 'node:test';
import { applyEnvNamespace } from '../src/server/env-namespace.mjs';

test('a deprecated name is published under the supported one and announced once', () => {
  const lines: string[] = [];
  const env: Record<string, string | undefined> = { NOD_NAMESPACE_TEST_A: 'kept' };
  const deprecated = applyEnvNamespace(env, (line) => lines.push(line));
  assert.deepEqual(deprecated, ['NOD_NAMESPACE_TEST_A']);
  assert.equal(env.MUTE_NAMESPACE_TEST_A, 'kept');
  assert.equal(lines.length, 1);
  assert.match(lines[0], /NOD_NAMESPACE_TEST_A is deprecated; use MUTE_NAMESPACE_TEST_A/);
  assert.match(lines[0], /will be removed in a later release/);
  applyEnvNamespace(env, (line) => lines.push(line));
  assert.equal(lines.length, 1, 'the second run says nothing');
});

test('a supported name is published under the deprecated one, and says nothing', () => {
  const lines: string[] = [];
  const env: Record<string, string | undefined> = { MUTE_NAMESPACE_TEST_B: 'new' };
  const deprecated = applyEnvNamespace(env, (line) => lines.push(line));
  assert.deepEqual(deprecated, []);
  assert.equal(env.NOD_NAMESPACE_TEST_B, 'new');
  assert.deepEqual(lines, []);
});

test('the supported name wins when both are set, and the deprecated name follows it', () => {
  const lines: string[] = [];
  const env: Record<string, string | undefined> = {
    NOD_NAMESPACE_TEST_C: 'old',
    MUTE_NAMESPACE_TEST_C: 'new',
  };
  applyEnvNamespace(env, (line) => lines.push(line));
  assert.equal(env.MUTE_NAMESPACE_TEST_C, 'new');
  assert.equal(env.NOD_NAMESPACE_TEST_C, 'new');
  assert.equal(lines.length, 1);
});

test('an unset name stays unset and nothing is invented', () => {
  const lines: string[] = [];
  const env: Record<string, string | undefined> = { MUTE_NAMESPACE_TEST_D: undefined };
  const deprecated = applyEnvNamespace(env, (line) => lines.push(line));
  assert.deepEqual(deprecated, []);
  assert.equal(env.MUTE_NAMESPACE_TEST_D, undefined);
  assert.deepEqual(lines, []);
});
