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
