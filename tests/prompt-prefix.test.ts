import assert from 'node:assert/strict';
import test from 'node:test';
import {
  orderForCache,
  prefixReuse,
  sharedPrefixLength,
  type PromptPart,
} from '../src/shared/prompt-prefix.ts';

const rules: PromptPart = { id: 'rules', text: 'RULES', stability: 'fixed' };
const tools: PromptPart = { id: 'tools', text: 'TOOLS', stability: 'fixed' };
const memory: PromptPart = { id: 'memory', text: 'MEMORY', stability: 'session' };
const message = (text: string): PromptPart => ({ id: 'message', text, stability: 'turn' });

test('fixed parts come first, then session parts, then turn parts', () => {
  const ordered = orderForCache([message('hi'), memory, rules]);
  assert.deepEqual(
    ordered.map((p) => p.id),
    ['rules', 'memory', 'message'],
  );
});

test('inside one group the given order is kept', () => {
  const ordered = orderForCache([tools, rules]);
  assert.deepEqual(
    ordered.map((p) => p.id),
    ['tools', 'rules'],
  );
});

test('the input list is not changed', () => {
  const input = [message('hi'), rules];
  orderForCache(input);
  assert.deepEqual(
    input.map((p) => p.id),
    ['message', 'rules'],
  );
});

test('shared prefix length counts leading equal characters', () => {
  assert.equal(sharedPrefixLength('abcd', 'abxy'), 2);
  assert.equal(sharedPrefixLength('abc', 'abc'), 3);
  assert.equal(sharedPrefixLength('', 'abc'), 0);
});

test('a new turn message keeps the fixed and session text as a shared prefix', () => {
  const reuse = prefixReuse(
    [rules, memory, message('first')],
    [message('second one'), rules, memory],
  );
  assert.ok(reuse !== null && reuse > 0.4 && reuse < 1);
});

test('putting the changing part first would have shared nothing', () => {
  const badFirst = sharedPrefixLength('first\nRULES', 'second\nRULES');
  assert.equal(badFirst, 0);
});

test('an empty request has no reuse number', () => {
  assert.equal(prefixReuse([rules], []), null);
});
