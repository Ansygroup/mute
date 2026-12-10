import assert from 'node:assert/strict';
import test from 'node:test';

import { browserGuideline, declaredTools, toolExposure } from '../src/providers/pi/index.ts';

const core = new Set(['send_message', 'read', 'bash', 'edit', 'write', 'react_to_message']);
const base = { freeTier: false, freeTierCore: core, restricted: false, compact: false };

test('a free-tier request declares only its core tools', () => {
  assert.equal(
    toolExposure({ name: 'send_message', eager: true }, { ...base, freeTier: true }),
    'direct',
  );
  assert.equal(
    toolExposure({ name: 'browser', eager: true }, { ...base, freeTier: true }),
    'deferred',
  );
});

test('a compact budget and a restricted request defer the rest', () => {
  // Policy change, disclosed in the pull request.
  // A tool outside the declared core is deferred on every ordinary request, so an eager tool
  // On a full budget is deferred too. Was: `direct`. A restricted private worker still declares
  // Its own tools, and an allow list still decides what a task-scoped turn gets.
  assert.equal(
    toolExposure({ name: 'browser', eager: true }, { ...base, compact: true }),
    'deferred',
  );
  // Browser is in the declared core because the prompt names it, so an eager browser stays on a
  // Full budget. Was: `deferred` on the second line below while it sat outside the core.
  assert.equal(toolExposure({ name: 'browser' }, base), 'deferred');
  assert.equal(toolExposure({ name: 'browser', eager: true }, base), 'direct');
  assert.equal(toolExposure({ name: 'photos', eager: true }, base), 'deferred');
  // A restricted request is narrowed by its allow list, not by deferring what is left.
  assert.equal(toolExposure({ name: 'browser' }, { ...base, restricted: true }), 'direct');
  // The declared core is what stays, and the search is always among it.
  assert.equal(toolExposure({ name: 'read', eager: true }, base), 'direct');
  assert.equal(toolExposure({ name: 'mute_tool_search' }, base), 'direct');
});

test('an allow list exposes exactly what it allows', () => {
  const allowTool = (name: string) => name === 'browser';
  assert.equal(toolExposure({ name: 'browser' }, { ...base, allowTool }), 'direct');
  assert.equal(
    toolExposure({ name: 'browser' }, { ...base, allowTool, freeTier: true }),
    'deferred',
    'the free tier still wins over an allow list',
  );
});

test('the prompt never tells the model to call a tool the request does not offer', () => {
  // Policy change, disclosed in the pull request.
  // The guideline used to name the browser tool by its internal id.
  // That id reached the owner's reply as an internal string.
  // The test now proves the guideline says which tool to use, naming none.
  const exposed = browserGuideline({ exposed: true, offered: true });
  assert.match(exposed ?? '', /^Use the browser tool for browser calls/);
  assert.doesNotMatch(exposed ?? '', /nod_browser|mute_tool_search|\w+_\w+/);

  const deferred = browserGuideline({ exposed: false, offered: true });
  assert.match(deferred ?? '', /load it with the tool search first/);
  assert.doesNotMatch(deferred ?? '', /^Use the browser tool for browser calls/);
  assert.doesNotMatch(deferred ?? '', /nod_browser|mute_tool_search|\w+_\w+/);

  assert.equal(browserGuideline({ exposed: false, offered: false }), undefined);
});

test('the heaviest schemas are deferred even in a compact budget', () => {
  for (const name of ['task', 'nod_browser']) {
    assert.equal(toolExposure({ name, eager: true }, { ...base, compact: true }), 'deferred', name);
    assert.equal(toolExposure({ name, eager: true }, base), 'deferred', name);
  }
  assert.equal(toolExposure({ name: 'read', eager: true }, base), 'direct');
  // Codemode stays declared: its tests drive it as a tool the session already has.
  assert.equal(toolExposure({ name: 'codemode', eager: true }, base), 'direct');
  // A task-scoped turn still gets the tool it was scoped to.
  const allowTool = (name: string) => name === 'task';
  assert.equal(toolExposure({ name: 'task' }, { ...base, allowTool }), 'direct');
});

test('a deferred heavy tool is declared only after the conversation loaded it', () => {
  const tools = [
    { name: 'read', exposure: 'direct' as const },
    { name: 'task', exposure: 'deferred' as const },
  ];
  assert.deepEqual(declaredTools(tools, new Set(), false), ['read']);
  assert.deepEqual(
    declaredTools(tools, new Set(), true),
    ['read'],
    'a compact budget keeps it out',
  );
  // Loading it through mute_tool_search is what makes it stay declared.
  assert.deepEqual(declaredTools(tools, new Set(['task']), false), ['read', 'task']);
});

test('the tool search is offered whenever the request carries it', () => {
  // Measured 2026-12-10 on groq: the prompt named mute_tool_search, the request did not carry
  // It, and the provider rejected the whole turn with "attempted to call tool
  // 'mute_tool_search' which was not in request.tools".
  assert.equal(toolExposure({ name: 'mute_tool_search' }, base), 'direct');
  assert.equal(toolExposure({ name: 'mute_tool_search' }, { ...base, compact: true }), 'direct');
  assert.equal(toolExposure({ name: 'mute_tool_search' }, { ...base, freeTier: true }), 'direct');
  assert.equal(toolExposure({ name: 'mute_tool_search' }, { ...base, restricted: true }), 'direct');
});

test('a task-scoped turn declares the search only when its allow list allows it', () => {
  const withSearch = (name: string) => name === 'mute_tool_search';
  const withoutSearch = (name: string) => name === 'read';
  assert.equal(
    toolExposure({ name: 'mute_tool_search' }, { ...base, allowTool: withSearch }),
    'direct',
  );
  assert.equal(
    toolExposure({ name: 'mute_tool_search' }, { ...base, allowTool: withoutSearch }),
    'deferred',
  );
  assert.equal(toolExposure({ name: 'read' }, { ...base, allowTool: withoutSearch }), 'direct');
});
