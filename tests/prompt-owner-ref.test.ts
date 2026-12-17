import assert from 'node:assert/strict';
import test from 'node:test';
import type { RuntimeContext } from '../src/ports/agent.ts';
import { firstInstruction } from '../src/runtime/prompt.ts';

const base = (ownerRef?: string): RuntimeContext =>
  ({
    history: [],
    attachments: [],
    currentMessageId: 'msg-1',
    ...(ownerRef ? { ownerRef } : {}),
  }) as unknown as RuntimeContext;

const body = (context: RuntimeContext) =>
  JSON.parse(firstInstruction(context, false, new Set()).replace(/^[^{]*/, '')) as Record<
    string,
    unknown
  >;

test('two owners with the same conversation do not build the same request body', () => {
  const one = firstInstruction(base('owner-a'), false, new Set());
  const two = firstInstruction(base('owner-b'), false, new Set());
  assert.notEqual(one, two);
  assert.ok(one.includes('"ownerRef":"owner-a"'));
  assert.ok(two.includes('"ownerRef":"owner-b"'));
});

test('the owner is stable across turns, so one owner keeps one prefix', () => {
  const first = body(base('owner-a'));
  const second = body({ ...base('owner-a'), currentMessageId: 'msg-2' } as RuntimeContext);
  assert.equal(first['ownerRef'], second['ownerRef']);
  assert.equal(first['ownerRef'], 'owner-a');
});

test('a turn with no owner carries no ownerRef at all', () => {
  assert.ok(!firstInstruction(base(), false, new Set()).includes('ownerRef'));
});

test('the owner costs one field in the body and nothing else', () => {
  const without = body(base());
  const withOwner = body(base('owner-a'));
  const added = Object.keys(withOwner).filter((key) => !(key in without));
  assert.deepEqual(added, ['ownerRef']);
  const bytes = JSON.stringify(withOwner).length - JSON.stringify(without).length;
  assert.ok(bytes > 0 && bytes < 80, `ownerRef added ${bytes} bytes`);
});
