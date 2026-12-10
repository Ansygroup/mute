import assert from 'node:assert/strict';
import test from 'node:test';
import { isFreeTierBaseUrl } from '../src/shared/free-tier.ts';

test('the local free-tier gateway is a free-tier endpoint at its own address', () => {
  for (const [url, origin] of [
    ['http://127.0.0.1:4310/v1', 'http://127.0.0.1:4310'],
    ['http://127.0.0.1:3001/v1', 'http://127.0.0.1:3001'],
    ['http://localhost:4747/v1', 'http://localhost:4747'],
    ['http://127.0.0.1:4310/v1/', 'http://127.0.0.1:4310'],
  ] as const)
    assert.equal(isFreeTierBaseUrl(url, origin), true, url);
});

test('another port on the same host is not the gateway', () => {
  for (const [url, origin] of [
    ['http://127.0.0.1:4311/v1', 'http://127.0.0.1:4310'],
    ['http://localhost:4747/v1', 'http://127.0.0.1:4310'],
  ] as const)
    assert.equal(isFreeTierBaseUrl(url, origin), false, url);
});

test('a paid endpoint is still not free just because it is local', () => {
  for (const url of [
    'http://127.0.0.1:4310/v2',
    'http://127.0.0.1:4310/api',
    'https://api.groq.com/openai/v1/chat/completions',
    'https://example.com/v1',
  ])
    assert.equal(isFreeTierBaseUrl(url), false, url);
});
