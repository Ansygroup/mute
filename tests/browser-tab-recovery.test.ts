import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { DaemonCommandError } from '../src/providers/agent-browser/screens.ts';
import { canRebindAfter, tabGone } from '../src/providers/agent-browser/tab-recovery.ts';
import { createBrowserFixture } from './browser-fixture.ts';
import { stagedLoginBrowser } from './login-fixture.ts';

/*
 * The failure that took main red: the container's browser dropped the bound
 * target, and every later action answered "tab_gone: bound tab is gone
 * (target …, last url …)". It happens once in a while, which is why it has to
 * be reproduced on purpose here.
 */
const gone = (url: string) =>
  new DaemonCommandError(`tab_gone: bound tab is gone (target ABC123, last url ${url})`);

test('a tab_gone error carries the url the tab was on', () => {
  assert.deepEqual(tabGone(gone('https://1.1.1.1/login')), { lastUrl: 'https://1.1.1.1/login' });
});

test('other daemon errors are not read as a dead tab', () => {
  assert.equal(tabGone(new DaemonCommandError('snapshot failed: no document')), undefined);
  assert.equal(tabGone(new Error('tab_gone')), undefined);
});

test('only reads are retried after a rebind', () => {
  const error = gone('https://1.1.1.1/login');
  for (const action of ['snapshot', 'evaluate', 'wait', 'tab_list'])
    assert.equal(canRebindAfter(action, error), true, action);
  for (const action of ['click', 'fill', 'type', 'press', 'select', 'open', 'navigate'])
    assert.equal(canRebindAfter(action, error), false, action);
});

test('a snapshot that meets a dead tab rebinds once and comes back', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'nod-tab-recovery-'));
  const fixture = stagedLoginBrowser();
  const commands: Array<Record<string, unknown>> = [];
  let died = false;
  const computer = createBrowserFixture({
    dataRoot: directory,
    run: fixture.run,
    onDaemonCommand: (command) => {
      commands.push(command);
      if (command.action === 'snapshot' && !died) {
        died = true;
        return gone('https://1.1.1.1/login');
      }
      return undefined;
    },
  });
  try {
    await computer.act('recovered', { action: 'open', url: 'https://1.1.1.1/login' });
    const snapshot = await computer.act('recovered', { action: 'snapshot' });
    assert.match(snapshot.text, /\S/);
    const actions = commands.map((command) => command.action);
    const first = actions.indexOf('snapshot');
    assert.deepEqual(actions.slice(first, first + 3), ['snapshot', 'tab_list', 'tab_switch']);
    // One rebind and one retry: a loop would switch again on the next failure.
    assert.equal(actions[first + 3], 'snapshot');
    assert.equal(actions.filter((action) => action === 'tab_switch').length, 1);
  } finally {
    await computer.dispose();
    await rm(directory, { recursive: true, force: true });
  }
});

test('a click that meets a dead tab fails instead of pressing twice', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'nod-tab-refused-'));
  const fixture = stagedLoginBrowser();
  const commands: Array<Record<string, unknown>> = [];
  const computer = createBrowserFixture({
    dataRoot: directory,
    run: fixture.run,
    onDaemonCommand: (command) => {
      commands.push(command);
      if (command.action === 'click') return gone('https://1.1.1.1/login');
      return undefined;
    },
  });
  try {
    await computer.act('refused', { action: 'open', url: 'https://1.1.1.1/login' });
    await assert.rejects(computer.act('refused', { action: 'click', selector: '@e3' }));
    const actions = commands.map((command) => command.action);
    assert.equal(actions.filter((action) => action === 'click').length, 1);
    assert.equal(actions.includes('tab_switch'), false);
  } finally {
    await computer.dispose();
    await rm(directory, { recursive: true, force: true });
  }
});
