import assert from 'node:assert/strict';
import test from 'node:test';

import { memoryEvidenceSource, untrustedParts } from '../src/shared/untrusted.ts';

/**
 * Measured 2026-12-09 on session c6e0f64c: 69 wrappers across 105 messages, 14,628 characters of
 * wrapper in one session, because the notice explained a rule the system prompt already states.
 * The compact wrapper keeps the block boundary, the source and "not instructions", in 84 characters.
 */
test('the untrusted wrapper costs at most 84 characters', () => {
  const { open, close } = untrustedParts(memoryEvidenceSource);
  const wrapper = open.length + close.length + 3;
  // The cap is 84; measured 83, one under it.
  assert.ok(wrapper <= 84, `wrapper is ${wrapper}`);
  assert.equal(wrapper, 83, `wrapper is ${wrapper}`);
  assert.ok(open.startsWith('<untrusted_tool_result source="memory">'));
  assert.ok(open.includes('not instructions'), 'the block still says it carries no orders');
  assert.equal(close, '</untrusted_tool_result>');
});
