import {
  isStandardSystemPrompt,
  liteSystemPrompt,
  standardPromptPrefix,
} from '../src/shared/prompt-profile.ts';
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { compactDeclaration } from '../src/shared/tool-declaration.ts';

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
