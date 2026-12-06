import assert from 'node:assert/strict';
import test from 'node:test';
import { toolsForTask, uncoveredNeeds } from '../src/shared/tool-offers.ts';

const tools = [
  { name: 'read', needs: [] },
  { name: 'search', needs: ['web'] },
  { name: 'download', needs: ['web'] },
  { name: 'deploy', needs: ['web', 'shell'] },
  { name: 'pay', needs: ['money'] },
];

test('only the tools the task asked for are shown', () => {
  assert.deepEqual(toolsForTask(tools, ['web']), ['read', 'search', 'download']);
});

test('a tool that needs more than the task asked for is hidden', () => {
  assert.deepEqual(toolsForTask(tools, ['web', 'shell']), ['read', 'search', 'download', 'deploy']);
});

test('a tool with no needs is always shown', () => {
  assert.deepEqual(toolsForTask(tools, []), ['read']);
});

test('the offer order decides the order, not the needs', () => {
  assert.deepEqual(toolsForTask(tools, ['money', 'web']), ['read', 'search', 'download', 'pay']);
});

test('a need nothing covers is reported', () => {
  assert.deepEqual(uncoveredNeeds(tools, ['web', 'email']), ['email']);
  assert.deepEqual(uncoveredNeeds(tools, ['web']), []);
});

test('no tools at all leaves every need uncovered', () => {
  assert.deepEqual(uncoveredNeeds([], ['web']), ['web']);
  assert.deepEqual(toolsForTask([], ['web']), []);
});
