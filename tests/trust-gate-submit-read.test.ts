import assert from 'node:assert/strict';
import test from 'node:test';
import { evaluateTrustBasis, validTrustSources } from '../src/server/trust-basis.ts';

/*
 * The judge is told that a step commits when it submits a form's final step. Nothing enforced that,
 * so a click that posted the owner's typed data could still come back as a read and run with
 * nobody having asked for it.
 */
const addressForm = {
  userMessages: [{ id: 'm1', at: '2026-12-22T10:00:00Z', text: 'find me a plumber near me' }],
  action: {
    name: 'NOD_browser',
    arguments: {
      action: 'click',
      control: 'Continue',
      submits: { method: 'POST', to: 'https://site.example/booking' },
      typedOnPage: ['12 Example Street', 'Ahmed'],
    },
  },
};

test('a step that submits typed data cannot be allowed as a read', () => {
  assert.deepEqual(evaluateTrustBasis({ run: true, source: 'read' }, addressForm), {
    basis: undefined,
    reason: 'read_disallowed',
  });
  assert.ok(!validTrustSources(addressForm).includes('read'));
});

test('a search that submits typed text stays preparation', () => {
  const search = {
    userMessages: addressForm.userMessages,
    action: {
      name: 'NOD_browser',
      arguments: {
        action: 'press',
        key: 'Enter',
        submits: { method: 'GET', to: 'https://site.example/search' },
        typedOnPage: ['plumber'],
      },
    },
  };
  assert.deepEqual(evaluateTrustBasis({ run: true, source: 'read' }, search), {
    basis: { kind: 'read' },
  });
});

test('a click with nothing typed stays preparation', () => {
  const next = {
    userMessages: addressForm.userMessages,
    action: {
      name: 'NOD_browser',
      arguments: {
        action: 'click',
        control: 'Next',
        submits: { method: 'POST', to: 'https://site.example/step2' },
        typedOnPage: [],
      },
    },
  };
  assert.deepEqual(evaluateTrustBasis({ run: true, source: 'read' }, next), {
    basis: { kind: 'read' },
  });
});

test('a step whose submit method is unknown and carries typed data is a commitment', () => {
  const unknown = {
    userMessages: addressForm.userMessages,
    action: {
      name: 'NOD_browser',
      arguments: { action: 'click', control: 'Send', submits: 'unknown', typedOnPage: ['hello'] },
    },
  };
  assert.deepEqual(evaluateTrustBasis({ run: true, source: 'read' }, unknown), {
    basis: undefined,
    reason: 'read_disallowed',
  });
});

test('an action with no arguments at all is still a read', () => {
  const nameless = { userMessages: addressForm.userMessages };
  assert.deepEqual(evaluateTrustBasis({ run: true, source: 'read' }, nameless), {
    basis: { kind: 'read' },
  });
  assert.deepEqual(validTrustSources(nameless), ['read', 'message:0']);
});
