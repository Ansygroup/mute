import assert from 'node:assert/strict';
import test from 'node:test';
import { redactSecretText, secretToken } from '../src/server/redaction.ts';

const fake = (parts: string[], length: number) =>
  [...parts, 'Q7wZ'.repeat(Math.ceil(length / 4)).slice(0, length)].join('_');

test('credentials inside any URL scheme are hidden', () => {
  for (const scheme of [
    'postgres',
    'postgresql',
    'mysql',
    'redis',
    'rediss',
    'mongodb+srv',
    'amqp',
  ])
    assert.equal(
      redactSecretText(
        `failed to connect to ${scheme}://nod:${fake(['pw'], 14)}@db.internal:5432/nod`,
      ),
      `failed to connect to ${scheme}://[redacted]@db.internal:5432/nod`,
    );
  assert.equal(
    redactSecretText('https://owner:hunter2hunter2@example.com/x'),
    'https://[redacted]@example.com/x',
  );
});

test('URLs without a password stay readable', () => {
  for (const text of [
    'ssh://git@github.com/n8n-io/nod.git',
    'postgres://localhost:5432/nod',
    'see https://example.com/a:b for details',
  ])
    assert.equal(redactSecretText(text), text);
});

test('more provider key shapes are hidden', () => {
  const keys = [
    fake(['sk', 'live'], 24),
    fake(['sk', 'test'], 24),
    fake(['rk', 'live'], 24),
    fake(['whsec'], 32),
    fake(['npm'], 36),
    fake(['hf'], 34),
    `123456789:AA${fake([], 33)}`,
  ];
  for (const key of keys) {
    assert.ok(secretToken.test(key), key.slice(0, 6));
    assert.equal(redactSecretText(`token is ${key} ok`), 'token is [redacted] ok');
  }
});

test('ordinary text that looks close is left alone', () => {
  for (const text of [
    'the sk_live_ prefix marks live keys',
    'ticket 12345678:AAshort',
    'hf_models are on the hub',
    'npm_config_cache is set',
    'call me at 10:30',
  ]) {
    assert.ok(!secretToken.test(text), text);
    assert.equal(redactSecretText(text), text);
  }
});

test('long punctuated text is still redacted quickly', () => {
  const text = 'a.'.repeat(50_000);
  const started = performance.now();
  assert.equal(redactSecretText(text), text);
  assert.ok(performance.now() - started < 1_000);
});
