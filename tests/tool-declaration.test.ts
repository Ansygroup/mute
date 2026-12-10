import {
  isStandardSystemPrompt,
  liteSystemPrompt,
  standardPromptPrefix,
} from '../src/shared/prompt-profile.ts';
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { z } from 'zod';
import { cardShape, cardTypeValues } from '../src/shared/presentation.ts';
import { toolDefinitions } from '../src/runtime/tools.ts';
import {
  compactDeclaration,
  declarationsOverBudget,
  freeTierDeclaredTools,
  shallowDeclaration,
} from '../src/shared/tool-declaration.ts';

describe('tool declarations', () => {
  test('a short description is left alone', () => {
    const tool = { name: 'read', description: 'Read a file.' };
    assert.equal(compactDeclaration(tool), tool);
  });

  test('a long description keeps its first sentence and every parameter', () => {
    const parameters = {
      type: 'object',
      properties: { oldText: { type: 'string', description: 'Exact text to replace.' } },
    };
    const tool = {
      name: 'edit',
      description: `Edit one file. ${'Then a long explanation that the model does not need first. '.repeat(20)}`,
      parameters,
    };
    const compact = compactDeclaration(tool);
    assert.equal(compact.description, 'Edit one file.');
    assert.equal(compact.parameters, parameters);
    assert.equal(compact.name, 'edit');
  });

  test('a description with no sentence break is capped', () => {
    const tool = { name: 'x', description: 'y'.repeat(400) };
    const compact = compactDeclaration(tool);
    assert.ok(compact.description!.length <= 161);
    assert.ok(compact.description!.endsWith('…'));
  });
});

describe('the free-tier system prompt', () => {
  test('it fits in the room a free-tier request has left', () => {
    const prompt = liteSystemPrompt();
    assert.ok(prompt.length <= 1_400, `the lite prompt is ${prompt.length} characters`);
  });

  test('it keeps the rules a wrong answer would break', () => {
    const prompt = liteSystemPrompt();
    for (const rule of [
      'authorize',
      'not verified',
      'never stated as fact',
      'share_file',
      'too long to send',
    ])
      assert.ok(prompt.includes(rule), `the lite prompt dropped: ${rule}`);
  });
});

describe('telling the standard prompt from a task prompt', () => {
  test('the standard prompt is recognised by its first line', () => {
    assert.equal(isStandardSystemPrompt(`${standardPromptPrefix} Anything after it.`), true);
  });

  test('a task or proactive prompt is not', () => {
    assert.equal(isStandardSystemPrompt('Watch the inbox and report a change.'), false);
  });
});

describe('shallow tool declarations on a free-tier endpoint', () => {
  const parameters = {
    type: 'object',
    description: 'Arguments for the edit tool.',
    required: ['path', 'oldText'],
    properties: {
      path: { type: 'string', description: 'Workspace path of the file to edit.' },
      oldText: { type: 'string', description: 'Exact text to replace.' },
      mode: { type: 'string', enum: ['replace', 'insert'], description: 'How to apply it.' },
      edits: {
        type: 'array',
        description: 'Several edits at once.',
        items: {
          type: 'object',
          properties: { find: { type: 'string', description: 'What to look for.' } },
        },
      },
      choice: {
        anyOf: [
          { type: 'string', description: 'A name.' },
          { type: 'number', description: 'A number.' },
        ],
      },
    },
  };

  test('every parameter description goes and every name, type, enum and required entry stays', () => {
    const tool = {
      name: 'edit',
      description: `Edit one file. ${'Then a long explanation the model does not need first. '.repeat(6)}`,
      parameters,
    };
    const shallow = shallowDeclaration(tool);
    assert.equal(shallow.description, 'Edit one file.');
    const schema = JSON.stringify(shallow.parameters);
    assert.ok(!schema.includes('"description"'), `a description survived: ${schema}`);
    assert.ok(!schema.includes('"title"'));
    assert.deepEqual((shallow.parameters as typeof parameters).required, ['path', 'oldText']);
    const properties = (shallow.parameters as typeof parameters).properties;
    assert.deepEqual(Object.keys(properties), ['path', 'oldText', 'mode', 'edits', 'choice']);
    assert.deepEqual(properties.mode.enum, ['replace', 'insert']);
    assert.equal(properties.path.type, 'string');
    assert.equal(properties.edits.items.properties.find.type, 'string');
    assert.equal(properties.choice.anyOf.length, 2);
  });

  test('the declaration it was given is not changed', () => {
    const tool = { name: 'edit', description: 'Edit one file.', parameters };
    shallowDeclaration(tool);
    assert.equal(parameters.properties.path.description, 'Workspace path of the file to edit.');
  });

  test('a tool with no parameters keeps its name and description', () => {
    const tool = { name: 'skills', description: 'List the guides.' };
    assert.deepEqual(shallowDeclaration(tool), { name: 'skills', description: 'List the guides.' });
  });
});

describe('free-tier declaration budget', () => {
  const entry = (name: string, size: number) => ({ name, body: 'x'.repeat(size) });

  test('nothing is hidden when the declared block fits', () => {
    const declared = [entry('mute_tool_search', 20), entry('read', 20)];
    assert.deepEqual(declarationsOverBudget(declared, freeTierDeclaredTools, 10_000), []);
  });

  test('the largest optional declarations go first, and the kept set stays', () => {
    const declared = [
      entry('mute_tool_search', 10),
      entry('send_message', 10),
      entry('task', 400),
      entry('flights', 300),
      entry('skills', 10),
    ];
    const hidden = declarationsOverBudget(declared, freeTierDeclaredTools, 200);
    assert.deepEqual(hidden, ['task', 'flights']);
    assert.ok(!hidden.includes('mute_tool_search'));
    assert.ok(!hidden.includes('send_message'));
  });

  test('a declaration that still fits after the kept set is not hidden', () => {
    const declared = [entry('mute_tool_search', 10), entry('skills', 10), entry('task', 900)];
    assert.deepEqual(declarationsOverBudget(declared, freeTierDeclaredTools, 200), ['task']);
  });
});

describe('the compact card declaration', () => {
  const types = cardTypeValues();
  const shallow = JSON.stringify(shallowDeclaration(toolDefinitions.send_message, types));

  test('it costs 3,000 characters or less on the free-tier path', () => {
    assert.ok(
      shallow.length <= 3_000,
      `the compact send_message declares ${shallow.length} characters`,
    );
  });

  test('every card the validator accepts is still offered by name', () => {
    assert.ok(types.length >= 8, `the validator offers only ${types.length} card types`);
    for (const type of types)
      assert.ok(shallow.includes(`"${type}"`), `the compact declaration dropped the ${type} card`);
  });

  test('the card fields live in the shape a card reads on request', () => {
    // The declaration carries the card types and no longer their fields: the full shape of one
    // Card is read on request, and a refused card comes back with the shape it needed.
    for (const field of ['"sub"', '"status"', '"compare"', '"facts"'])
      assert.ok(
        types.some((type) => cardShape(type)?.includes(field)),
        `no card shape carries ${field}`,
      );
    assert.ok(
      shallow.length <= JSON.stringify(toolDefinitions.send_message).length + 1,
      'the declaration is smaller than the free-tier shallow one, which cannot be',
    );
  });
});

test('a tool the session loaded is never hidden to fit the budget', () => {
  const declared = [
    { name: 'mute_tool_search' },
    { name: 'workspace_read' },
    { name: 'a_very_long_tool_name_that_costs_characters' },
  ];
  const keep = new Set(['mute_tool_search', 'workspace_read']);
  const hidden = declarationsOverBudget(declared, keep, 10);
  assert.deepEqual(hidden, ['a_very_long_tool_name_that_costs_characters']);
});
