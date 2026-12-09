import assert from 'node:assert/strict';
import test from 'node:test';
import { briefDeclaration } from '../src/shared/tool-declaration.ts';
import { toolDefinitions } from '../src/runtime/tools.ts';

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
