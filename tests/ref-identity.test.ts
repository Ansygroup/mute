import assert from 'node:assert/strict';
import test from 'node:test';
import {
  currentRef,
  elementIdentity,
  noRefMemory,
  rememberRefs,
  snapshotIdentities,
} from '../src/providers/agent-browser/ref-identity.ts';

const button = (name: string) => ({ role: 'button', name });

test('two elements that share a role and a name are told apart by their ordinal', () => {
  const identities = snapshotIdentities([
    ['e1', button('Archive')],
    ['e2', button('Archive')],
    ['e3', { role: 'link', name: 'Inbox' }],
  ]);
  assert.equal(identities.get('e1'), elementIdentity('button', 'Archive', 0));
  assert.equal(identities.get('e2'), elementIdentity('button', 'Archive', 1));
  assert.notEqual(identities.get('e1'), identities.get('e2'));
});

test('an id keeps working after a re-read that renumbered the element', () => {
  const first = rememberRefs(noRefMemory(), [
    ['e12', button('Archive')],
    ['e13', { role: 'link', name: 'Inbox' }],
  ]);
  const second = rememberRefs(first, [
    ['e40', { role: 'link', name: 'Inbox' }],
    ['e41', button('Archive')],
  ]);
  assert.equal(currentRef(second, 'e12'), 'e41');
  assert.equal(currentRef(second, 'e13'), 'e40');
});

test('a chain of re-reads resolves in one hop', () => {
  const one = rememberRefs(noRefMemory(), [['e1', button('Send')]]);
  const two = rememberRefs(one, [['e2', button('Send')]]);
  const three = rememberRefs(two, [['e3', button('Send')]]);
  assert.equal(currentRef(three, 'e1'), 'e3');
  assert.equal(currentRef(three, 'e2'), 'e3');
  assert.equal(currentRef(three, 'e3'), 'e3');
});

test('an element that is gone is left where it was, so the refusal can name it', () => {
  const first = rememberRefs(noRefMemory(), [['e1', button('Delete')]]);
  const second = rememberRefs(first, [['e2', button('Save')]]);
  assert.equal(currentRef(second, 'e1'), 'e1');
  assert.equal(second.lastRef.has(elementIdentity('button', 'Delete', 0)), false);
});

test('a ref that did not move is not rewritten', () => {
  const first = rememberRefs(noRefMemory(), [['e7', button('Next')]]);
  const second = rememberRefs(first, [['e7', button('Next')]]);
  assert.equal(second.aliases.size, 0);
  assert.equal(currentRef(second, 'e7'), 'e7');
});
