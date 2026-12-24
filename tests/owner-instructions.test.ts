import assert from 'node:assert/strict';
import test from 'node:test';
import {
  hasOwnerInstructions,
  needsInstruction,
  type OwnerInstructions,
} from '../src/server/owner-instructions.ts';

const ownerMessage = (text: string) => ({ id: null, at: '2026-12-23T09:00:00.000Z', text });

test('a saved instruction runs only when it has owner words and no pending replacement', () => {
  assert.equal(needsInstruction(null), true);
  assert.equal(needsInstruction({ messages: [] }), true);
  assert.equal(needsInstruction({ messages: [ownerMessage('   ')] }), true);
  assert.equal(
    needsInstruction({ messages: [ownerMessage('Summarize my inbox every morning.')] }),
    false,
  );
  assert.equal(
    needsInstruction({
      messages: [ownerMessage('Summarize my inbox every morning.')],
      requiresReplacement: true,
    }),
    true,
  );
});

test('an owner approval is an instruction on its own', () => {
  const approval: OwnerInstructions = {
    messages: [],
    approvals: [
      {
        id: 'approval-1',
        at: '2026-12-23T09:00:00.000Z',
        definition: { prompt: 'Send the digest.' },
      },
    ],
  };
  assert.equal(hasOwnerInstructions(approval), true);
  assert.equal(needsInstruction(approval), false);
});

test('a message marked background only does not authorize scheduled work', () => {
  const backgroundOnly: OwnerInstructions = {
    messages: [{ ...ownerMessage('Ana sends invoices on Fridays.'), canAuthorize: false }],
  };
  assert.equal(hasOwnerInstructions(backgroundOnly), false);
  assert.equal(needsInstruction(backgroundOnly), true);
});
