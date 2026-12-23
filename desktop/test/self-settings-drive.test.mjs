import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createComputerHelper } from '../main/computer-helper.mjs';

/**
 * Mute driving its own Settings, at the level where the click actually happens.
 *
 * This file imports the helper and nothing else, so it runs with no packages installed: the binary
 * that would be `agent-desktop` is a fake script here, and it records every argument it was given.
 * That is the point - the assertion is on what the driver told the computer to do, so deleting the
 * driving leaves the test red instead of green.
 */

const settingsTree = (motion) => ({
  role: 'window',
  name: 'Mute',
  children: [
    {
      role: 'navigation',
      name: 'Settings categories',
      children: [
        { role: 'button', name: 'General', states: ['selected'] },
        { role: 'button', name: 'Voice & audio' },
        { role: 'button', name: 'Rules' },
      ],
    },
    {
      role: 'switch',
      name: 'Reduce motion',
      value: motion,
      states: motion === 'on' ? ['checked'] : [],
    },
  ],
});

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'mute-self-drive-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const log = join(root, 'log.jsonl');
  const motion = join(root, 'motion');
  await writeFile(motion, 'off');
  const binary = join(root, 'agent-desktop');
  await writeFile(
    binary,
    `#!/usr/bin/env node
const fs = require('node:fs');
const args = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify({ args }) + '\\n');
const motionFile = ${JSON.stringify(motion)};
const motion = () => fs.readFileSync(motionFile, 'utf8');
const tree = (value) => ({
  role: 'window',
  name: 'Mute',
  children: [
    {
      role: 'navigation',
      name: 'Settings categories',
      children: [
        { role: 'button', name: 'General', states: ['selected'] },
        { role: 'button', name: 'Voice & audio' },
        { role: 'button', name: 'Rules' },
      ],
    },
    {
      role: 'switch',
      name: 'Reduce motion',
      value,
      states: value === 'on' ? ['checked'] : [],
    },
  ],
});
let answer = { ok: true, data: {} };
if (args[0] === 'list-windows') answer = { ok: true, data: [] };
if (args[0] === 'inspect') answer = { ok: true, data: { complete: true, tree: tree(motion()) } };
if (args[0] === 'snapshot' && args.includes('--root'))
  answer = {
    ok: true,
    data: {
      complete: true,
      tree: {
        role: 'switch',
        name: 'Reduce motion',
        value: motion(),
        states: motion() === 'on' ? ['checked'] : [],
      },
    },
  };
if (args[0] === 'snapshot' && !args.includes('--root'))
  answer = { ok: true, data: { complete: true, tree: tree(motion()) } };
if (args[0] === 'click') {
  fs.writeFileSync(motionFile, motion() === 'on' ? 'off' : 'on');
  answer = { ok: true, data: { disposition: { delivery: 'delivered_verified' } } };
}
process.stdout.write(JSON.stringify(answer));
`,
    { mode: 0o755 },
  );
  const helper = createComputerHelper({
    binary,
    home: join(root, 'home'),
    requestPermission: async () => {},
    presence: {
      ownPid: -1,
      idleSeconds: () => 5,
      show: () => {},
      hide: () => {},
      focusSelf: () => {},
      clipboard: {
        save: () => '',
        write: () => {},
        restore: () => {},
      },
    },
    ownerWaitMs: 300,
    lingerMs: 20,
    backgroundLingerMs: 20,
    platform: 'darwin',
  });
  const calls = async () =>
    (await readFile(log, 'utf8').catch(() => ''))
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line).args.join(' '));
  return { helper, calls, motion: () => readFile(motion, 'utf8') };
}

test('Mute presses a control in its own settings and the change lands', async (t) => {
  const desktop = await fixture(t);
  const inspected = await desktop.helper.request({
    op: 'inspect',
    app: 'Mute',
    bundle: 'dev.mute.desktop',
  });
  assert.match(inspected.context, /Reduce motion/);
  assert.equal(await desktop.motion(), 'off');
  await desktop.helper.request({
    op: 'press',
    app: 'Mute',
    bundle: 'dev.mute.desktop',
    ref: '@self01:e12',
    expected: inspected.state,
    control: { role: 'switch', name: 'Reduce motion' },
  });
  assert.ok(
    (await desktop.calls()).includes('click @self01:e12'),
    'the click has to reach the computer, or nothing was driven',
  );
  assert.equal(await desktop.motion(), 'on', 'the setting the press landed on has to change');
  const after = await desktop.helper.request({
    op: 'inspect',
    app: 'Mute',
    bundle: 'dev.mute.desktop',
  });
  assert.match(after.context, /switch "Reduce motion" = "on"/);
});

test('a press is refused when the window changed since the step was checked', async (t) => {
  const desktop = await fixture(t);
  const inspected = await desktop.helper.request({
    op: 'inspect',
    app: 'Mute',
    bundle: 'dev.mute.desktop',
  });
  await assert.rejects(
    desktop.helper.request({
      op: 'press',
      app: 'Mute',
      bundle: 'dev.mute.desktop',
      ref: '@self01:e12',
      expected: 'not-the-state-that-was-checked',
      control: { role: 'switch', name: 'Reduce motion' },
    }),
    /STALE_REF/,
  );
  assert.ok(!(await desktop.calls()).some((call) => call.startsWith('click')));
  assert.equal(await desktop.motion(), 'off');
});
