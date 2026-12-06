// Proves the owner-side status payload is behind the local access key: an
// Anonymous request and a wrong key are both refused, the owner key is served.
// Usage: tsx scripts/free-tier-status-auth-proof.ts

import Fastify from 'fastify';
import { registerLocalAccess } from '../src/server/access.ts';
import { STATUS_PATH, registerFreeTierGateway } from '../src/server/free-tier/gateway.ts';
import { freeTierChain } from '../src/server/free-tier/providers.ts';

const key = 'owner'.padEnd(43, 'x');
const app = Fastify();
registerLocalAccess(app, 4331, { key, bearer: true });
registerFreeTierGateway(app, {
  chain: freeTierChain,
  fetchFn: (async () => new Response('{}', { status: 500 })) as unknown as typeof fetch,
  probe: false,
});
const host = { host: 'localhost:4331' };
const call = async (name: string, headers: Record<string, string>) => {
  const res = await app.inject({ method: 'GET', url: STATUS_PATH, headers });
  console.log(
    JSON.stringify({
      request: name,
      status: res.statusCode,
      body: res.statusCode === 200 ? 'owner payload served' : res.body.slice(0, 120),
      namesProviders: res.body.includes(freeTierChain[0]!.name),
    }),
  );
};
await call('anonymous', host);
await call('wrong key', { ...host, authorization: `Bearer ${'z'.repeat(43)}` });
await call('owner key', { ...host, authorization: `Bearer ${key}` });
await app.close();
