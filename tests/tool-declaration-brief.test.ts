import assert from 'node:assert/strict';
import test from 'node:test';
import {
  briefCardDeclaration,
  briefDeclaration,
  cardFieldGuide,
} from '../src/shared/tool-declaration.ts';
import { toolDefinitions } from '../src/runtime/tools.ts';
import { cardShape, cardTypeValues, presentationInputSchema } from '../src/shared/presentation.ts';
import { cardStats, recordCard, resetCardStats } from '../src/runtime/card-stats.ts';

// Measured 2026-12-09: fourteen declared tools cost 11,711 characters of a 16,000 ceiling.
const perToolCap = 428;

const definitions = toolDefinitions as unknown as Record<
  string,
  { name: string; description?: string; parameters?: unknown }
>;
const byName = (name: string) =>
  definitions[name] ?? Object.values(definitions).find((tool) => tool?.name === name);

test('a brief declaration fits the per-tool cap a free-tier request can afford', () => {
  const names = [
    'task',
    'send_message',
    'skills',
    'mute',
    'manage_apps',
    'workspace_read',
    'delegate',
    'share_file',
  ];
  const sizes: string[] = [];
  for (const name of names) {
    const tool = byName(name);
    assert.ok(tool, `${name} is declared by a turn`);
    const size = JSON.stringify(briefDeclaration(tool)).length;
    sizes.push(`${name}:${size}`);
    assert.ok(size <= perToolCap, `${name} is ${size} characters, over ${perToolCap}: ${sizes}`);
  }
});

test('a required parameter keeps its type and its enum', () => {
  const tool = {
    name: 'saved_work',
    description: 'Start or control saved work.',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['list', 'start'], description: 'What to do.' },
        note: { type: 'string', description: 'Optional prose.' },
      },
      required: ['action'],
    },
  };
  const brief = briefDeclaration(tool) as unknown as {
    parameters: { properties: Record<string, unknown>; required: string[] };
  };
  assert.deepEqual(Object.keys(brief.parameters.properties), ['action']);
  assert.deepEqual(brief.parameters.properties.action, {
    type: 'string',
    enum: ['list', 'start'],
  });
  assert.deepEqual(brief.parameters.required, ['action']);
});

test('a declaration that repeats its schema under strict drops the copy', () => {
  const tool = {
    name: 'repeat',
    description: 'Says the same thing twice.',
    parameters: { type: 'object', properties: { a: { type: 'string' } }, required: ['a'] },
    strict: { type: 'object', properties: { a: { type: 'string' } }, required: ['a'] },
  };
  const brief = briefDeclaration(tool) as unknown as Record<string, unknown>;
  assert.equal(brief.strict, undefined);
  assert.ok(JSON.stringify(brief).length < JSON.stringify(tool).length);
});

// Measured 2026-12-10: the spelled-out card schema is 15,315 characters of the 16,314 that
// Send_message cost a request. A reference plus the field names is 934, and the field names are
// What a model needs to fill a card without spending a call to look the shape up.
test('send_message keeps every card field name and stays under 1,200 characters', () => {
  const tool = byName('send_message');
  assert.ok(tool);
  const cards = cardTypeValues();
  const declared = briefCardDeclaration(tool, cards);
  const size = JSON.stringify({
    name: 'send_message',
    description: declared.description,
    parameters: declared.parameters,
  }).length;
  assert.ok(size <= 1_200, `send_message is ${size} characters, over 1,200`);
  for (const type of cards)
    assert.match(
      String(declared.description),
      new RegExp(`\\b${type}\\(`),
      `${type} has no field line`,
    );
});

test('a card type the validator accepts cannot be missing from the guide', () => {
  const cards = cardTypeValues();
  assert.deepEqual(
    cards.filter((type) => !cardFieldGuide[type]),
    [],
    'a type the validator accepts has no field line',
  );
  assert.deepEqual(
    Object.keys(cardFieldGuide).filter((type) => !cards.includes(type)),
    [],
    'the guide names a type the validator does not accept',
  );
});

test('a card the validator refuses is still refused, so a reference cannot loosen it', () => {
  assert.equal(presentationInputSchema.safeParse({ version: 1, type: 'items' }).success, false);
  assert.equal(presentationInputSchema.safeParse({ version: 1, type: 'nonsense' }).success, false);
});

test('the correction carries the shape of the refused type, and no other', () => {
  const shape = cardShape('seats');
  assert.ok(shape, 'seats has a shape');
  assert.equal(JSON.parse(shape).properties.type.const, 'seats');
  assert.equal(shape.includes('"columns"'), false, 'a compare field leaked into the seats shape');
  assert.equal(cardShape('nonsense'), undefined);
});

test('every card a turn sends is counted, and a refused card is counted separately', () => {
  resetCardStats();
  recordCard('items', 'ok');
  recordCard('seats', 'card_failed');
  recordCard('seats', 'card_failed');
  // The correction path: a card of the refused type that passes afterwards is a recovery, not
  // A plain success, because the two answer different questions.
  recordCard('seats', 'ok');
  recordCard('items', 'ok');
  assert.deepEqual(cardStats(), {
    items: { ok: 2, card_failed: 0, card_failed_recovered: 0 },
    seats: { ok: 0, card_failed: 2, card_failed_recovered: 1 },
  });
  resetCardStats();
});
