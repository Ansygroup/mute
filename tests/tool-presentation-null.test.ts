import assert from 'node:assert/strict';
import test from 'node:test';
import Ajv from 'ajv';
import { openSchema } from '../src/providers/pi/index.ts';
import { normalizePresentationInput, toolDefinitions } from '../src/runtime/tools.ts';

// The declarations a provider sees for a card argument. Measured 2026-12-10: Groq answered
// `presentation: null` and the turn failed, because the declaration only allowed an object.
// Schema errors read "['/presentation': expected object, but got null]", and the owner's message
// Went unanswered for a reply that simply had no card to show.
const validateOpen = new Ajv({ strict: false }).compile(openSchema);
const cardParameters = toolDefinitions.send_message.parameters as {
  properties: { presentation: object };
};
const validateCard = new Ajv({ strict: false }).compile(cardParameters.properties.presentation);

test('a model that has nothing to present can send null instead of a card', () => {
  assert.equal(validateOpen(null), true, JSON.stringify(validateOpen.errors));
  assert.equal(
    validateOpen({ type: 'text', body: 'hi' }),
    true,
    JSON.stringify(validateOpen.errors),
  );
});

test('the permissive declaration still refuses a value that is not an object at all', () => {
  assert.equal(validateOpen('a card'), false);
  assert.equal(validateOpen(7), false);
  assert.equal(validateOpen([]), false);
});

test('send_message declares its card as nullable', () => {
  assert.equal(validateCard(null), true, JSON.stringify(validateCard.errors));
  assert.equal(validateCard({ type: 'facts' }), true, JSON.stringify(validateCard.errors));
  assert.equal(validateCard('a card'), false);
});

test('a null card is read as no card, and a real one keeps its empty sources list', () => {
  assert.equal(normalizePresentationInput(null), undefined);
  assert.deepEqual(normalizePresentationInput({ type: 'text', body: 'hi' }), {
    type: 'text',
    body: 'hi',
    sources: [],
  });
});
