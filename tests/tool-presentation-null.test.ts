import assert from 'node:assert/strict';
import test from 'node:test';
import Ajv from 'ajv';
import { openSchema } from '../src/providers/pi/index.ts';

// The declaration a provider sees for an argument it must not validate. Measured 2026-12-10:
// Groq answered `presentation: null` and the turn failed with
// "parameters for tool send_message did not match schema: errors: ['/presentation': expected object, but got null]".
const validate = new Ajv({ strict: false }).compile(openSchema);

test('a model that has nothing to present can send null instead of a card', () => {
  assert.equal(validate(null), true, JSON.stringify(validate.errors));
  assert.equal(validate({ type: 'text', body: 'hi' }), true, JSON.stringify(validate.errors));
});

test('the declaration still refuses a value that is not an object at all', () => {
  assert.equal(validate('a card'), false);
  assert.equal(validate(7), false);
  assert.equal(validate([]), false);
});
