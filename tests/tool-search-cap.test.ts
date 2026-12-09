import assert from 'node:assert/strict';
import test from 'node:test';
import {
  advanceLoadedTurn,
  forgetLoadedTools,
  loadedIdleTurns,
  loadedToolsFor,
  markLoadedToolsUsed,
  rememberLoadedTools,
  searchLoadCap,
} from '../src/providers/pi/loaded-tools.ts';

const catalog = Array.from({ length: 22 }, (_, index) => `tool_${index}`);

// Measured 2026-12-09: one search loaded eight tools and the declared block went from 7 to 22.
test('one search adds at most the cap', () => {
  forgetLoadedTools('cap-one');
  rememberLoadedTools('cap-one', catalog.slice(0, 8));
  assert.equal(loadedToolsFor('cap-one').size, searchLoadCap);
});

test('twenty turns with five searches stay under the cap and end empty', () => {
  forgetLoadedTools('cap-two');
  const searchTurns = new Set([1, 4, 8, 9, 13]);
  const sizes: number[] = [];
  for (let turn = 0; turn < 20; turn += 1) {
    advanceLoadedTurn('cap-two');
    if (searchTurns.has(turn)) rememberLoadedTools('cap-two', catalog.slice(turn, turn + 8));
    sizes.push(loadedToolsFor('cap-two').size);
  }
  assert.ok(Math.max(...sizes) <= searchLoadCap * 2, `sizes ${sizes.join(',')}`);
  assert.equal(sizes.at(-1), 0);
});

test('a tool survives its idle turns and then leaves', () => {
  forgetLoadedTools('cap-three');
  rememberLoadedTools('cap-three', ['workspace_read']);
  for (let turn = 0; turn < loadedIdleTurns; turn += 1) advanceLoadedTurn('cap-three');
  assert.ok(loadedToolsFor('cap-three').has('workspace_read'));
  advanceLoadedTurn('cap-three');
  assert.equal(loadedToolsFor('cap-three').has('workspace_read'), false);
});

// A call on the turn the tool would have left renews it for a full run of idle turns.
test('a tool called on its last idle turn stays', () => {
  forgetLoadedTools('cap-four');
  rememberLoadedTools('cap-four', ['workspace_read']);
  for (let turn = 0; turn < loadedIdleTurns; turn += 1) advanceLoadedTurn('cap-four');
  markLoadedToolsUsed('cap-four', ['workspace_read']);
  advanceLoadedTurn('cap-four');
  assert.ok(loadedToolsFor('cap-four').has('workspace_read'));
  for (let turn = 0; turn < loadedIdleTurns; turn += 1) advanceLoadedTurn('cap-four');
  assert.equal(loadedToolsFor('cap-four').has('workspace_read'), false);
});

test('a tool that left can be loaded again', () => {
  forgetLoadedTools('cap-five');
  rememberLoadedTools('cap-five', ['task']);
  for (let turn = 0; turn <= loadedIdleTurns; turn += 1) advanceLoadedTurn('cap-five');
  assert.equal(loadedToolsFor('cap-five').has('task'), false);
  rememberLoadedTools('cap-five', ['task']);
  assert.ok(loadedToolsFor('cap-five').has('task'));
});
