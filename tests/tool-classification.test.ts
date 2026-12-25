import assert from 'node:assert/strict';
import test from 'node:test';
import { toolDefinitions, projectMemoryTool, codeGraphTool } from '../src/runtime/tools.ts';
import {
  browserTools,
  classificationFor,
  nearestToolNames,
  networkTools,
  toolClassifications,
  unknownDeclaredTools,
  workspaceToolNames,
} from '../src/shared/tool-classification.ts';
import { taskLimits } from '../src/shared/task-limits.ts';

test('tool classification: every registered tool carries a classification', () => {
  const registered = [...Object.values(toolDefinitions), projectMemoryTool, codeGraphTool];
  for (const tool of registered) {
    assert.deepEqual(tool.classification, toolClassifications[tool.name], tool.name);
    assert.ok(toolClassifications[tool.name], `${tool.name} has no classification`);
  }
});

test('tool classification: the Pi extension tools are classified', () => {
  for (const name of [
    'web_enable',
    'web_search',
    'fetch_content',
    'get_search_content',
    'source_check',
    'mute_tool_search',
    'codemode',
  ])
    assert.ok(toolClassifications[name], `${name} has no classification`);
});

test('tool classification: a task that declares a web tool gets the network', () => {
  for (const name of ['web_search', 'fetch_content', 'flights', 'codemode'])
    assert.equal(taskLimits([name]).network, true, name);
  assert.equal(taskLimits(['files']).network, false);
});

test('tool classification: every tool a task can name is accepted', () => {
  const registered = [...Object.values(toolDefinitions), projectMemoryTool, codeGraphTool].map(
    (tool) => tool.name,
  );
  for (const name of [...Object.keys(toolClassifications), ...workspaceToolNames, ...registered])
    assert.deepEqual(unknownDeclaredTools([name]), [], name);
  for (const name of [
    'mcp__records',
    'mcp__records__read',
    'mcp__1password__list_items',
    'nod',
    'mute_browser',
    'nod_browser',
  ])
    assert.deepEqual(unknownDeclaredTools([name]), [], name);
});

test('tool classification: a declared name that matches no tool is refused, with the nearest', () => {
  for (const name of ['shell', 'read_files', 'mcp_records', 'browser-run'])
    assert.deepEqual(unknownDeclaredTools([name]), [name], name);
  assert.deepEqual(unknownDeclaredTools(['files', 'shell']), ['shell']);
  assert.deepEqual(nearestToolNames('browser-run'), ['browser_run']);
  assert.deepEqual(nearestToolNames('shell'), []);
});

test('tool classification: the declared browser name resolves in both spellings', () => {
  for (const name of ['browser', 'mute_browser', 'nod_browser']) {
    assert.equal(classificationFor(name), toolClassifications.browser, name);
    assert.ok(browserTools.has(name), name);
    assert.ok(networkTools.has(name), name);
    // A stored task list naming the browser in either spelling keeps its network bound.
    assert.equal(taskLimits([name]).network, true, name);
  }
});
