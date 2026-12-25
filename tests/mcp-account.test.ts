import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { createDiscoveredConnections } from '../src/server/discovered-connections.ts';

// The resolver behind the account line on an MCP approval card. It runs through the real factory and
// the real query; only the pool is a stub, because these cases are about which row a namespace lands
// on, not about Postgres.

type Row = {
  id: string;
  owner_id: string;
  service: string;
  name: string;
  display_name: string | null;
  account_name: string | null;
  paths: Array<{ id: string; kind: string; endpoint: string; tool?: string }>;
  reconnect_required: boolean;
  created_at: string;
};

function row(service: string, name: string, account: string, paths: number): Row {
  const id = randomUUID();
  return {
    id,
    owner_id: randomUUID(),
    service,
    name,
    display_name: name,
    account_name: account,
    paths: Array.from({ length: paths }, () => ({
      id: randomUUID(),
      kind: 'mcp',
      endpoint: `http://127.0.0.1:9/${randomUUID()}`,
    })),
    reconnect_required: false,
    created_at: new Date().toISOString(),
  };
}

async function resolver(rows: Row[]) {
  // The query the resolver makes, answered from the rows in the order production would return them.
  const database = {
    query: async (sql: string) =>
      String(sql).includes('FROM discovered_connections')
        ? { rows, rowCount: rows.length }
        : { rows: [], rowCount: 0 },
    connect: async () => ({
      query: async () => ({ rows: [], rowCount: 0 }),
      release: () => {},
    }),
  } as never;
  return createDiscoveredConnections(database, {
    ownerId: rows[0]?.owner_id ?? randomUUID(),
    baseUrl: 'http://localhost:4310',
    grantVault: { read: async () => ({ value: 'synthetic-token', version: 1 }) } as never,
    transport: { callTool: async () => ({ content: [] }) } as never,
    oauth: {} as never,
  });
}

test('a service that normalises to nothing still names its own connection', async () => {
  const only = row('!!!', 'Synthetic unnamed server', 'synthetic-account', 1);
  const discovered = await resolver([only]);
  assert.deepEqual(await discovered.mcpAccountFor('app'), {
    name: 'Synthetic unnamed server',
    identity: 'synthetic-account',
  });
});

test('one row with two MCP paths takes two names and both land on that connection', async () => {
  const two = row('linear', 'Synthetic linear', 'synthetic-account', 2);
  const discovered = await resolver([two]);
  assert.equal((await discovered.mcpAccountFor('linear'))?.name, 'Synthetic linear');
  assert.equal((await discovered.mcpAccountFor('linear_2'))?.name, 'Synthetic linear');
});

test('a two-path row does not shift the namespace of the server after it', async () => {
  // The old per-row mapping consumed one name for this row, so `notion` was handed to the row after
  // it and the card named the neighbouring server's connection. This is that case.
  const two = row('linear', 'Synthetic linear', 'linear-account', 2);
  const after = row('notion', 'Synthetic notion', 'notion-account', 1);
  const discovered = await resolver([two, after]);
  assert.equal((await discovered.mcpAccountFor('notion'))?.identity, 'notion-account');
  assert.equal((await discovered.mcpAccountFor('linear_2'))?.identity, 'linear-account');
});

test('a namespace with no match records nothing, so the card says Unknown', async () => {
  const discovered = await resolver([row('linear', 'Synthetic linear', 'linear-account', 1)]);
  assert.equal(await discovered.mcpAccountFor('linear_9'), undefined);
});
