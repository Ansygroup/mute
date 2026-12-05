import assert from 'node:assert/strict';
import test from 'node:test';
import { toolDefinitions, projectMemoryTool, codeGraphTool } from '../src/runtime/tools.ts';
import { toolClassifications } from '../src/shared/tool-classification.ts';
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
