import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';

const modulePath = new URL('../desktop/runtime/index.mjs', import.meta.url).href;

test('desktop: a machine from before the rename starts, and its containers go before its networks', async () => {
  const { computerNames, computerNetworks, finishRuntime, legacyComputerNetworks } = await import(
    modulePath
  );
  const root = await mkdtemp(join(tmpdir(), 'desktop-networks-'));
  // The identity the callers pass is the hash of the data root, which is also the identity
  // computerNames builds, so the network names and the container names agree as they do on a machine.
  const identity = createHash('sha256')
    .update(process.platform === 'win32' ? resolve(root).toLowerCase() : resolve(root))
    .digest('hex')
    .slice(0, 12);
  const networks = computerNetworks(identity);
  const legacy = legacyComputerNetworks(identity);
  const names = computerNames(root);
  // The state a working 0.10.25 install is in: the containers it started are still attached to the
  // legacy networks, because quitting stops them and a stopped container keeps its endpoint.
  const attached = new Map<string, Set<string>>([
    [names.postgres, new Set([legacy.control])],
    [legacy.workspace, new Set([legacy.workspace])],
    [legacy.browser, new Set([legacy.browser])],
  ]);
  const subnets = new Map<string, string>([
    [legacy.control, '172.31.80.0/24'],
    [legacy.workspace, '172.31.81.0/24'],
    [legacy.browser, '172.31.82.0/24'],
  ]);
  const order: string[] = [];
  const joined: string[] = [];
  const roles = ['control', 'workspace', 'browser'];
  const runDocker = async (args: string[]) => {
    const holders = (network: string) =>
      [...attached].filter(([, held]) => held.has(network)).map(([name]) => name);
    if (args[0] === 'rm' && args[1] === '--force') {
      attached.delete(args[2]);
      order.push(`container rm ${args[2]}`);
      return '';
    }
    if (args[0] === 'network' && args[1] === 'rm') {
      // Docker's own rule: a network with a container on it cannot be removed.
      const holders2 = holders(args[2]);
      if (holders2.length) throw new Error(`network ${args[2]} has active endpoints`);
      subnets.delete(args[2]);
      order.push(`network rm ${args[2]}`);
      return '';
    }
    if (args[0] === 'network' && args[1] === 'create') {
      const subnet = args[args.indexOf('--subnet') + 1];
      const name = args.at(-1) as string;
      // Docker's own rule: two networks cannot hold the same subnet.
      for (const [held, heldSubnet] of subnets)
        if (heldSubnet === subnet)
          throw new Error('Pool overlaps with other one on this address space');
      subnets.set(name, subnet);
      order.push(`network create ${name}`);
      return '';
    }
    if (args[0] === 'network' && args[1] === 'inspect') {
      const subnet = subnets.get(args[2]);
      if (!subnet) throw new Error('No such network');
      const role = roles.find((item) => args[2].includes(`-${item}-`));
      return JSON.stringify([
        {
          Driver: 'bridge',
          Scope: 'local',
          EnableIPv6: false,
          Internal: false,
          IPAM: { Config: [{ Subnet: subnet }] },
          Options: {
            'com.docker.network.bridge.name': `mute-${role}`,
            'com.docker.network.bridge.enable_icc': 'false',
          },
        },
      ]);
    }
    if (args[0] === 'container' && args[1] === 'inspect') {
      if (!attached.has(args[2])) throw new Error('No such container');
      return JSON.stringify([
        {
          Config: { Labels: { 'dev.mute.desktop.experiment': 'true' } },
          State: { Running: false },
        },
      ]);
    }
    if (args[0] === 'stop') {
      order.push(`container stop ${args.at(-1)}`);
      return '';
    }
    if (args[0] === 'rm') {
      attached.delete(args[1]);
      order.push(`container rm ${args[1]}`);
      return '';
    }
    if (args[0] === 'run') {
      const name = args[args.indexOf('--name') + 1];
      const network = args[args.indexOf('--network') + 1];
      attached.set(name, new Set([network]));
      joined.push(network);
      order.push(`container run ${name} on ${network}`);
      return '';
    }
    if (args[0] === 'volume') return '';
    if (args[0] === 'inspect' && args[1] === '--format') return 'true';
    return '';
  };
  try {
    const runtime = await finishRuntime({
      dataRoot: root,
      resourcesPath: root,
      assets: root,
      manifest: {
        images: ['postgres', 'workspace', 'browser'].map((name) => ({
          name,
          id: `sha256:${name}`,
        })),
      },
      identity,
      saved: { port: 54329, password: 'synthetic' },
      controlRoot: root,
      docker: join(root, 'docker'),
      path: process.env.PATH ?? '',
      dockerEnvironment: { DOCKER_HOST: '', DOCKER_CONFIG: root },
      runDocker,
      runGuest: async () => '',
      signal: new AbortController().signal,
      status: () => {},
      prepareImage: async () => {},
      database: {
        url: 'postgresql://mute:synthetic@127.0.0.1:1/mute',
        password: 'synthetic',
        pendingMove: false,
        moved: async () => {},
      },
      runtimeReady: Promise.resolve(),
      memoryBytes: 16 * 1024 ** 3,
    });
    await runtime.computerReady;

    const created = order
      .filter((step) => step.startsWith('network create'))
      .map((step) => step.split(' ').at(-1));
    assert.deepEqual(created.sort(), [networks.browser, networks.control, networks.workspace]);
    assert.deepEqual(joined.sort(), [networks.browser, networks.workspace]);
    for (const name of joined)
      assert.ok(created.includes(name), `${name} was joined but never created`);

    // The containers the pre-rename build started are removed, together with the names this build
    // uses, so their endpoints release the legacy networks.
    const removedContainers = order
      .filter((step) => step.startsWith('container rm '))
      .map((step) => step.slice('container rm '.length));
    for (const name of [...Object.values(names), legacy.workspace, legacy.browser])
      assert.ok(removedContainers.includes(name), `${name} was left attached`);

    // The ordering is the fix: a network cannot be removed while a container holds it, and a new
    // network cannot be created on a subnet an old one still holds.
    const firstContainer = order.findIndex((step) => step.startsWith('container rm '));
    const firstNetworkRm = order.findIndex((step) => step.startsWith('network rm '));
    const firstCreate = order.findIndex((step) => step.startsWith('network create '));
    assert.ok(firstContainer >= 0 && firstNetworkRm > firstContainer, order.join(' | '));
    assert.ok(firstCreate > firstNetworkRm, order.join(' | '));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
