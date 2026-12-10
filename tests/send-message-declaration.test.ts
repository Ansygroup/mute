import assert from 'node:assert/strict';
import test from 'node:test';
import { toolDefinitions } from '../src/runtime/tools.ts';
import { cardTypeValues, presentationInputSchema } from '../src/shared/presentation.ts';

const declaration = (
  toolDefinitions as Record<string, { description?: string; parameters?: unknown }>
).send_message!;
const schema = JSON.stringify(declaration.parameters ?? {});

test('the send_message declaration stays small enough to leave room for the request', () => {
  // Measured 2026-12-10: the card schema alone was 16,028 characters in a request whose
  // Ceiling is 16,000. The declaration is now a type list, and the shapes are read on request.
  assert.ok(schema.length < 4_000, `the schema is ${schema.length} characters`);
  assert.ok((declaration.description?.length ?? 0) < 800);
});

test('every card type the validator accepts is still listed', () => {
  for (const type of cardTypeValues())
    assert.ok(schema.includes(type), `missing card type ${type}`);
});

test('the validator still refuses a card that does not match its shape', () => {
  assert.equal(presentationInputSchema.safeParse({ type: 'items', items: [] }).success, false);
  assert.equal(presentationInputSchema.safeParse({ type: 'nope' }).success, false);
});
