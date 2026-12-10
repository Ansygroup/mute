import assert from 'node:assert/strict';
import test from 'node:test';
import { messageIds, rememberInput } from '../src/server/memory-learning.ts';
import { memoryActions, memoryCall, toolDefinitions } from '../src/runtime/tools.ts';

test('the memory tool takes the three shapes a model sends', () => {
  assert.deepEqual(memoryCall({ action: 'memory_learn', args: {} }), {
    action: 'memory_learn',
    args: {},
  });
  assert.deepEqual(memoryCall({ action: 'memory_learn' }), { action: 'memory_learn', args: {} });
  assert.deepEqual(memoryCall({ args: { action: 'memory_learn' } }), {
    action: 'memory_learn',
    args: {},
  });
  assert.deepEqual(memoryCall({ args: { action: 'memory_find', query: 'office' } }), {
    action: 'memory_find',
    args: { query: 'office' },
  });
});

test('the model-facing schema does not require action or args', () => {
  const schema = toolDefinitions.memory.parameters as {
    properties?: Record<string, unknown>;
    required?: string[];
  };
  assert.ok(schema.properties?.action);
  assert.ok(schema.properties?.args);
  assert.deepEqual(schema.required ?? [], []);
});

test('a call with no usable action names the accepted actions and shows an example', () => {
  assert.throws(
    () => memoryCall({}),
    (error: Error) => {
      for (const action of memoryActions) assert.match(error.message, new RegExp(action));
      assert.match(error.message, /\{action:"memory_learn", args:\{\}\}/);
      return true;
    },
  );
});

test('a made-up action is refused through either shape', () => {
  assert.throws(() => memoryCall({ args: { action: 'memory_write' } }), /memory needs an action/);
  assert.throws(() => memoryCall({ action: 'memory_write' }), /memory needs an action/);
});

test('memory_learn takes message ids or the messages themselves', () => {
  assert.deepEqual(rememberInput.parse({ messages: ['id-1'] }), { messages: ['id-1'] });
  // A message given as an object names its text, so it parses to the text itself.
  assert.deepEqual(
    rememberInput.parse({ messages: [{ role: 'user', text: 'my office is 123' }] }),
    {
      messages: ['my office is 123'],
    },
  );
  assert.deepEqual(rememberInput.parse({}), {});
});

test('a message sent instead of its id resolves to the owner message with that text', () => {
  const messages = [
    { id: 'a', text: 'my office is 123' },
    { id: 'b', text: 'my manager is Sam' },
  ];
  assert.deepEqual(messageIds(['b', { text: 'my office is 123' }], messages), ['b', 'a']);
  assert.deepEqual(messageIds([{ text: 'not said by the owner' }], messages), ['']);
});
