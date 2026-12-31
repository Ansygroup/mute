import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { finishRuntime } from '../runtime/index.mjs';

/*
 * The region between `Local runtime prepared.` and the browser step is where the main process
 * stopped answering for 55.4 seconds on the 31 December run, with no line of any kind in it. These
 * cases drive the real `finishRuntime` region with a stubbed docker so the marks are proven to fire
 * at their call sites, in order, and to leave a `begin` with no `end` when the call they name does
 * not return. A mark set that silently does not fire would read exactly like a region with no
 * blocks in it, which is the failure this guards against.
 */

const NETS = new Map();

function stubDocker(overrides = {}) {
  const created = new Map();
  return async (args, extra = {}) => {
    if (overrides.handle) {
      const handled = await overrides.handle(args, extra);
      if (handled !== undefined) return handled;
    }
    if (args[0] === 'network' && args[1] === 'inspect') {
      const known = created.get(args[2]);
      if (!known) throw new Error('no such network');
      return JSON.stringify([
        {
          Driver: 'bridge',
          Scope: 'local',
          EnableIPv6: false,
          Internal: false,
          IPAM: { Config: [{ Subnet: known.subnet }] },
          Options: {
            'com.docker.network.bridge.name': known.bridge,
            'com.docker.network.bridge.enable_icc': 'false',
          },
        },
      ]);
    }
    if (args[0] === 'network' && args[1] === 'create') {
      const name = args[args.length - 1];
      const option = (prefix) =>
        args.find((argument) => argument.startsWith(prefix))?.slice(prefix.length);
      created.set(name, {
        subnet: args[args.indexOf('--subnet') + 1],
        bridge: option('com.docker.network.bridge.name='),
      });
      return '';
    }
    if (args[0] === 'container' && args[1] === 'inspect') throw new Error('no such container');
    if (args[0] === 'image' && args[1] === 'ls') return '';
    if (args[0] === 'inspect') return 'true';
    return '';
  };
}

async function region({ prepareImage, marks = [] } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'mute-ready-'));
  const runDocker = stubDocker({
    handle: async (args) => {
      if (args[0] === 'network' && args[1] === 'create') {
        const name = args[args.length - 1];
        NETS.set(name, args);
      }
      return undefined;
    },
  });
  const runtime = await finishRuntime({
    dataRoot: root,
    resourcesPath: root,
    assets: root,
    manifest: {
      images: [
        { name: 'postgres', id: 'p', reference: 'postgres:1', file: 'postgres.tar.zst' },
        { name: 'workspace', id: 'w', reference: 'workspace:1', file: 'workspace.tar.zst' },
        { name: 'browser', id: 'b', reference: 'browser:1', file: 'browser.tar.zst' },
      ],
    },
    identity: 'test',
    saved: {},
    controlRoot: root,
    docker: '/usr/bin/docker',
    path: process.env.PATH,
    dockerEnvironment: {},
    runDocker,
    runGuest: async () => '',
    signal: undefined,
    status: () => {},
    prepareImage: prepareImage ?? (async () => {}),
    database: undefined,
    onMoved: undefined,
    runtimeReady: Promise.resolve(),
    mark: (line) => marks.push(line.replace(/ ms=\d+$/, '')),
    memoryBytes: 16 * 1024 ** 3,
    swap: false,
  });
  // A region that fails is still a region worth reading: the failure is the answer.
  await runtime.computerReady.catch(() => {});
  await rm(root, { recursive: true, force: true });
  return marks;
}

test('the ready region marks each call it makes, in order, and pairs every edge', async () => {
  const marks = await region();
  const names = marks.map((line) => line.replace(/^step=/, '').split(' ')[0]);
  const order = [
    'status',
    'image.workspace',
    'image.browser',
    'startContainers',
    'images.workspace',
    'container.workspace',
    'images.browser',
    'container.browser',
    'waitForContainers',
    'runtimeReady',
    'removeStaleImages',
    'heartbeat',
  ];
  for (const name of order)
    assert.ok(names.includes(name), `the region marks ${name}, or a block there cannot be named`);

  const positions = (name) =>
    names.map((value, index) => (value === name ? index : -1)).filter((i) => i >= 0);
  assert.ok(positions('images.workspace')[0] < positions('container.workspace')[0]);
  assert.ok(positions('container.browser')[0] < positions('waitForContainers')[0]);
  assert.ok(positions('startContainers')[0] < positions('images.workspace')[0]);

  for (const line of marks) assert.match(line, /^step=\S+ edge=\S+/);
  const unpaired = [
    'images.workspace',
    'images.browser',
    'container.workspace',
    'container.browser',
    'waitForContainers',
    'startContainers',
    'runtimeReady',
    'removeStaleImages',
  ].filter((name) => {
    const edges = marks
      .filter((line) => line.startsWith(`step=${name} `))
      .map((line) => line.split(' ')[1]);
    return (
      edges.filter((edge) => edge === 'edge=begin').length !==
      edges.filter((edge) => edge === 'edge=end').length
    );
  });
  assert.deepEqual(unpaired, [], 'a region that finished leaves no begin without an end');
  assert.ok(
    marks.some((line) => line.startsWith('step=heartbeat edge=summary')),
    'the region says how many beats it kept, or the loop had nothing to run on cannot be told from a held loop',
  );
});

test('an image that never loads leaves its begin mark and no end mark', async () => {
  const marks = await region({
    prepareImage: async (name) => {
      if (name === 'workspace')
        throw Object.assign(new Error('image load failed'), { code: 'EIO' });
    },
  });
  const workspace = marks
    .filter((line) => line.startsWith('step=image.workspace '))
    .map((l) => l.split(' ')[1]);
  assert.deepEqual(workspace, ['edge=begin', 'edge=error'], 'the failed load is named, not silent');
  assert.ok(
    marks.some((line) => line.startsWith('step=images.workspace edge=begin')),
    'the await that never finished is named by its begin mark',
  );
  assert.ok(
    !marks.some((line) => line.startsWith('step=images.workspace edge=end')),
    'and no end mark claims it finished',
  );
  assert.ok(
    marks.some((line) => line.startsWith('step=startContainers edge=error')),
    'the region records that it failed rather than only that it began',
  );
  /*
   * A mark that names the step and not the fault leaves the reader guessing, and on the 31 December
   * run four steps failed in one window with no way to tell whether they shared a cause. The reason
   * has to be on the line, not recoverable from somewhere else.
   */
  const failed = marks.find((line) => line.startsWith('step=image.workspace edge=error'));
  assert.match(
    failed,
    /code=EIO reason="image load failed"/,
    'the failed mark carries the error code and its first line, not only that it failed',
  );
});

test('the heartbeat starts before the region it measures, not after it', async () => {
  /*
   * The stub has to outlive one beat interval or there is no series to read - and a region that
   * finishes inside a second is exactly the case where the old placement looked correct.
   */
  const marks = await region({
    prepareImage: () => new Promise((resolve) => setTimeout(resolve, 1200)),
  });
  const at = (prefix) => marks.findIndex((line) => line.startsWith(prefix));
  const firstBeat = at('step=heartbeat edge=beat');
  assert.ok(firstBeat >= 0, 'the region keeps a beat series');
  assert.ok(
    firstBeat < at('step=status edge=entry'),
    'the first beat lands before the region opens, or maxLate describes a window that excludes the block',
  );
  assert.ok(
    firstBeat < at('step=image.workspace edge=begin'),
    'and before the image loads, which are the calls that can hold the loop',
  );
});
