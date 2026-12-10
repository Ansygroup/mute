import assert from 'node:assert/strict';
import test from 'node:test';

import { rejectedToolName } from '../src/shared/tool-rejection.ts';

test('the provider sentence names the tool the model called', () => {
  const reason =
    "Tool call validation failed: attempted to call tool 'json' which was not in request.tools (HTTP 400)";
  assert.equal(rejectedToolName(reason), 'json');
});

test('the other word order the same provider uses is read too', () => {
  assert.equal(
    rejectedToolName('The model called tool "nod_browser" which was not in request.tools'),
    'nod_browser',
  );
});

test('a rejection that does not name a tool is not guessed at', () => {
  assert.equal(rejectedToolName('tool_use_failed'), undefined);
  assert.equal(rejectedToolName('429 rate_limit_exceeded'), undefined);
  assert.equal(rejectedToolName(''), undefined);
});
