import assert from 'node:assert/strict';
import test from 'node:test';
import { allowlistedEnv, droppedSecretNames, looksSecret } from '../src/shared/env-allowlist.ts';

const env = {
  PATH: '/usr/bin',
  HOME: '/home/task',
  GROQ_API_KEY: 'placeholder',
  TZ: undefined,
};

test('only the allowed names survive and an unset value is dropped', () => {
  assert.deepEqual(allowlistedEnv(env, ['PATH', 'TZ']), { PATH: '/usr/bin' });
  assert.deepEqual(allowlistedEnv(env, []), {});
});

test('a value is passed through unchanged', () => {
  assert.deepEqual(allowlistedEnv({ PATH: '/a:/b' }, ['PATH']), { PATH: '/a:/b' });
});

test('a name that looks like a secret is recognised', () => {
  assert.equal(looksSecret('GROQ_API_KEY'), true);
  assert.equal(looksSecret('GITHUB_TOKEN'), true);
  assert.equal(looksSecret('DB_PASSWORD'), true);
  assert.equal(looksSecret('PATH'), false);
  assert.equal(looksSecret('HOME'), false);
});

test('dropped secret names are listed without their values', () => {
  assert.deepEqual(droppedSecretNames(env, ['PATH']), ['GROQ_API_KEY']);
  assert.deepEqual(droppedSecretNames(env, ['PATH', 'GROQ_API_KEY']), []);
});

test('a secret the owner allowed on purpose is not reported as dropped', () => {
  assert.deepEqual(allowlistedEnv(env, ['GROQ_API_KEY']), { GROQ_API_KEY: 'placeholder' });
  assert.deepEqual(droppedSecretNames({ GROQ_API_KEY: 'placeholder' }, ['GROQ_API_KEY']), []);
});

test('a plain environment reports nothing dropped', () => {
  assert.deepEqual(droppedSecretNames({ PATH: '/usr/bin', HOME: '/home' }, []), []);
  assert.deepEqual(droppedSecretNames({ PATH: '/usr/bin' }, ['PATH']), []);
});
