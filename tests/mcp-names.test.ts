import assert from 'node:assert/strict';
import test from 'node:test';
import { mcpNamespaceNames, mcpPart } from '../src/shared/mcp-names.ts';

// The names the model sees, and the only implementation of them. A second copy of this rule drifted
// once and named the wrong account on an approval card, so these cases pin the two ways it drifted.

test('a service that normalises to nothing is still named', () => {
  assert.equal(mcpPart('!!!'), 'app');
  assert.deepEqual(mcpNamespaceNames(['!!!']), ['app']);
});

test('a repeated service takes the next free name', () => {
  assert.deepEqual(mcpNamespaceNames(['linear', 'linear', 'linear']), [
    'linear',
    'linear_2',
    'linear_3',
  ]);
});

test('a long service is cut to twenty characters', () => {
  assert.equal(mcpNamespaceNames(['a-very-long-service-name-here'])[0], 'a_very_long_service_');
});

test('one row with two MCP paths takes two names, in path order', () => {
  // A connection row with two MCP paths is two servers, so the second path takes `_2` and every
  // namespace after it shifts. One entry per row would shift everything after it by one.
  assert.deepEqual(mcpNamespaceNames(['linear', 'linear', 'notion']), [
    'linear',
    'linear_2',
    'notion',
  ]);
});
