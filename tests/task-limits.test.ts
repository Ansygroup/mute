import assert from 'node:assert/strict';
import test from 'node:test';
import { boxNetworkTools } from '../src/shared/tool-classification.ts';
import {
  taskBoxNetwork,
  taskHasNoNetwork,
  taskLimits,
  taskNetworkReason,
} from '../src/shared/task-limits.ts';

test('a task whose declared tools stay in the box runs with the network off', () => {
  for (const tools of [['edit', 'read'], ['bash'], ['bash', 'read', 'grep']]) {
    assert.equal(taskBoxNetwork(tools), false, tools.join(' '));
    assert.equal(taskLimits(tools).network, false, tools.join(' '));
    assert.equal(taskHasNoNetwork(tools), true, tools.join(' '));
  }
});

test('a tool that reaches out from the server does not turn the box network on', () => {
  // The defect this closes: bash plus any tool classified as reaching out used to attach the box
  // to the network, though that tool's own call leaves from the server and never enters the box.
  for (const name of [
    'browser',
    'browser_run',
    'sign_in',
    'apps',
    'computer',
    'web_search',
    'fetch_content',
    'get_search_content',
    'site_read',
    'flights',
    'codemode',
  ]) {
    const tools = ['bash', name];
    assert.equal(taskBoxNetwork(tools), false, name);
    assert.equal(taskLimits(tools).network, false, name);
    // The page still says what it always said: a tool that reaches out was declared.
    assert.equal(taskHasNoNetwork(tools), false, name);
  }
});

test('no registered tool both runs in the box and reaches out, so every declared list is offline', () => {
  // The recorded decision is no egress until a proxy on a unix socket in the workspace can be the
  // box's one route out. A tool that does both is what would turn the box network on; when one is
  // registered this fails, and the proof in tests/sandbox-limits.test.ts gains its positive case.
  assert.deepEqual([...boxNetworkTools], []);
});

test('a task that declared no list at all keeps the default sandbox', () => {
  assert.equal(taskBoxNetwork(undefined), true);
  assert.equal(taskLimits(undefined).network, true);
  assert.equal(taskHasNoNetwork(undefined), false);
});

test('the box network and the page fact answer different questions', () => {
  const tools = ['bash', 'web_search'];
  assert.equal(taskBoxNetwork(tools), false);
  assert.equal(taskHasNoNetwork(tools), false);
});

test('the task page is told which of the two reasons leaves a task offline', () => {
  // Declared nothing that reaches out.
  assert.equal(taskNetworkReason(['bash']), 'declared-none');
  assert.equal(taskNetworkReason(['edit', 'read']), 'declared-none');
  // Declared tools that reach out, from Mute and not from the box.
  assert.equal(taskNetworkReason(['bash', 'web_search']), 'reaches-from-server');
  assert.equal(taskNetworkReason(['bash', 'browser']), 'reaches-from-server');
  // No line at all: the task declared no list and keeps the default sandbox.
  assert.equal(taskNetworkReason(undefined), undefined);
  // The two reasons never overlap, so one sentence can never stand for the other.
  for (const tools of [['bash'], ['bash', 'browser'], ['bash', 'web_search']]) {
    const reason = taskNetworkReason(tools);
    assert.notEqual(reason, undefined, tools.join(' '));
    assert.equal(taskHasNoNetwork(tools), reason === 'declared-none', tools.join(' '));
  }
});
