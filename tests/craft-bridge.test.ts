import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import {
  craftBridgeCommand,
  craftBridgeEndpoint,
  craftBridgeTools,
  craftToolAllowed,
  createCraftBridge,
  isCraftBridgeEndpoint,
} from '../src/server/craft-bridge.ts';
import { createDiscoveredConnections } from '../src/server/discovered-connections.ts';
import { mcpToolNames } from '../src/runtime/tools.ts';

function fakeChild() {
  const events = new EventEmitter() as EventEmitter & {
    stderr: EventEmitter;
    exitCode: number | null;
    killed: boolean;
    kill: (signal?: string) => void;
    signals: string[];
  };
  events.stderr = new EventEmitter();
  events.exitCode = null;
  events.killed = false;
  events.signals = [];
  events.kill = (signal?: string) => {
    events.signals.push(signal ?? 'SIGTERM');
    events.exitCode = 0;
  };
  return events;
}

test('the bridge listens on loopback and the app is the gate for code-running tools', () => {
  const { command, args } = craftBridgeCommand();
  assert.equal(command, 'npx');
  assert.ok(args.includes('127.0.0.1'), `the host must be loopback: ${args.join(' ')}`);
  assert.ok(args.includes('--stateful'), 'a stateless bridge loses the open page');
  const stdio = args[args.indexOf('--stdio') + 1] ?? '';
  // The server no longer offers tools that act on the machine: the app's allowlist is a second
  // Gate, not the only one.
  assert.match(stdio, / mcp --restricted --allow-web$/, `the server flags changed: ${stdio}`);
  assert.doesNotMatch(stdio, /--allow-run|--all-tools|--allow-capture/, stdio);
  // A pinned bridge is the only way --host keeps meaning what it means today.
  assert.ok(args.includes('supergateway@4.4.0'), `the bridge is not pinned: ${args.join(' ')}`);
  assert.equal(isCraftBridgeEndpoint(craftBridgeEndpoint), true);
  assert.equal(isCraftBridgeEndpoint('https://example.com/mcp'), false);
  for (const name of craftBridgeTools) assert.equal(craftToolAllowed(name), true, name);
  for (const name of [
    'web_site_sign_in',
    'web_page_js_analyze',
    'core_archive_extract',
    'native_run',
  ])
    assert.equal(craftToolAllowed(name), false, name);
});

test('the supervisor starts the process once and reports it up', () => {
  const spawned: Array<{ command: string; args: string[] }> = [];
  const child = fakeChild();
  const bridge = createCraftBridge({
    spawnFn: ((command: string, args: string[]) => {
      spawned.push({ command, args });
      return child;
    }) as never,
  });
  const started = bridge.start();
  assert.equal(spawned.length, 1);
  assert.equal(started.up, true);
  assert.equal(bridge.start().up, true, 'a second start does not spawn again');
  assert.equal(spawned.length, 1);
});

test('a line the process prints becomes the last error, and a failed probe restarts it', async () => {
  const child = fakeChild();
  let spawns = 0;
  let fetchFails = false;
  const bridge = createCraftBridge({
    spawnFn: (() => {
      spawns += 1;
      return child;
    }) as never,
    fetchFn: (async () => {
      if (fetchFails) throw new Error('connect ECONNREFUSED');
      return new Response('{}', { status: 200 });
    }) as never,
    now: () => 1_000,
  });
  bridge.start();
  child.stderr.emit('data', Buffer.from('Error: EADDRINUSE 127.0.0.1:8420\n'));
  assert.match(String(bridge.status().lastError), /EADDRINUSE/);

  const healthy = await bridge.check();
  assert.equal(healthy.up, true);
  assert.equal(spawns, 1);

  fetchFails = true;
  const restarted = await bridge.check();
  assert.equal(spawns, 2, 'a probe that cannot reach the bridge starts it again');
  assert.equal(restarted.restarts, 1);
  assert.equal(restarted.lastCheckAt, 1_000);
});

test('the restart is bounded, so a broken bridge is not respawned forever', async () => {
  let spawns = 0;
  const child = fakeChild();
  const bridge = createCraftBridge({
    maxRestarts: 2,
    spawnFn: (() => {
      spawns += 1;
      return child;
    }) as never,
    fetchFn: (async () => {
      throw new Error('down');
    }) as never,
  });
  bridge.start();
  await bridge.check();
  await bridge.check();
  await bridge.check();
  assert.equal(spawns, 3, 'one start and two restarts');
  assert.equal(bridge.status().restarts, 2);
});

test('only the allowed tools of a server that carries an allowlist reach the model', () => {
  const server = {
    connectionId: 'c1',
    pathId: 'p1',
    service: 'mcp-0123456789abcdef01234567',
    name: 'Craft Anything',
    accountName: 'this machine',
    allowlist: [...craftBridgeTools],
    tools: [
      { name: 'web_site_open', description: 'open', inputSchema: { type: 'object' } },
      { name: 'web_site_capture', description: 'capture', inputSchema: { type: 'object' } },
      { name: 'web_site_sign_in', description: 'sign in', inputSchema: { type: 'object' } },
    ],
  };
  const names = mcpToolNames([server as never])[0]?.tools.map((entry) => entry.tool.name);
  assert.deepEqual(names, ['web_site_open', 'web_site_capture']);

  const open = { ...server, allowlist: undefined };
  const all = mcpToolNames([open as never])[0]?.tools.map((entry) => entry.tool.name);
  assert.deepEqual(all, ['web_site_open', 'web_site_capture', 'web_site_sign_in']);
});

test('the tool that reopens a toolset is not offered, so the allowlist cannot be widened from inside', () => {
  // Measured on 2026-12-11: in restricted mode enable_toolset still accepted native, runtime,
  // Browser and application, and the tool list grew from 29 to 35 with the capture tools back.
  assert.equal(craftToolAllowed('enable_toolset'), false);
  assert.equal(craftToolAllowed('list_toolsets'), true, 'reading the toolset list is harmless');
  const server = {
    connectionId: 'c1',
    pathId: 'p1',
    service: 'mcp-0123456789abcdef01234567',
    name: 'Craft Anything',
    accountName: 'this machine',
    allowlist: [...craftBridgeTools],
    tools: [
      { name: 'list_toolsets', description: 'list', inputSchema: { type: 'object' } },
      { name: 'enable_toolset', description: 'enable', inputSchema: { type: 'object' } },
    ],
  };
  const offered = mcpToolNames([server as never])[0]?.tools.map((entry) => entry.tool.name);
  assert.deepEqual(offered, ['list_toolsets']);
});

test('a tool the allowlist leaves out is refused at call time, not only hidden', async () => {
  // The advertised list hides the tool, but CONNECTED_MCP_CALL took whatever name it was given,
  // so a model that named a tool it was never offered still had it run on the bridge.
  const connectionId = randomUUID();
  const pathId = randomUUID();
  const row = {
    id: connectionId,
    owner_id: 'synthetic-owner',
    service: 'mcp-0123456789abcdef01234567',
    name: 'Craft Anything',
    display_name: null,
    account_name: 'this machine',
    account_id: randomUUID(),
    paths: [{ id: pathId, kind: 'mcp', endpoint: craftBridgeEndpoint, auth: 'none' }],
    reconnect_required: false,
  };
  const answer = async (sql: string) =>
    String(sql).includes('FROM discovered_connections')
      ? { rows: [row], rowCount: 1 }
      : { rows: [], rowCount: 0 };
  const database = {
    query: answer,
    connect: async () => ({ query: answer, release: () => {} }),
  } as never;
  const called: string[] = [];
  const discovered = await createDiscoveredConnections(database, {
    ownerId: row.owner_id,
    baseUrl: 'http://localhost:4310',
    grantVault: {
      read: async () => ({ value: 'synthetic-token', version: 1 }),
    } as never,
    transport: {
      callTool: async (_endpoint: string, _headers: Record<string, string>, name: string) => {
        called.push(name);
        return { content: [] };
      },
    } as never,
    oauth: {} as never,
  });
  const call = (tool: string) =>
    discovered.execute('CONNECTED_MCP_CALL', { connectionId, pathId, tool, input: {} });

  await assert.rejects(call('web_site_sign_in'), (error: Error) => {
    assert.match(error.message, /not available on this connection/);
    assert.match(error.message, /web_site_open/);
    return true;
  });
  assert.deepEqual(called, [], 'a tool outside the allowlist never reaches the bridge');

  await call('web_site_open');
  assert.deepEqual(called, ['web_site_open'], 'an allowed tool still runs');
});

test('the address check runs the app’s own command, not a second copy of it', async () => {
  const script = await readFile(
    new URL('../scripts/check-craft-bridge.mjs', import.meta.url),
    'utf8',
  );
  // A second copy of the command could drift, and the check would then prove loopback for a
  // Command nobody runs.
  assert.match(script, /import\('\.\.\/src\/server\/craft-bridge\.ts'\)/);
  assert.doesNotMatch(script, /supergateway@/);
  assert.doesNotMatch(script, /craft-anything-cli mcp/);
  const { args } = craftBridgeCommand();
  const host = args[args.indexOf('--host') + 1];
  assert.equal(host, '127.0.0.1');
});
