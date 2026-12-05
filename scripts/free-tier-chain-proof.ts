// Proves the free-tier fallback chain through Mute's own gateway code.
// Registers the real /v1/chat/completions handler with a chain built from
// freeTierChain, makes real upstream requests, and reports which provider
// served each one, the status, the timing and the reply.
// API keys come from the environment; the gateway never logs them.
// Usage: tsx scripts/free-tier-chain-proof.ts [--requests N] [--providers a,b] [--prompt text]

import { registerFreeTierGateway } from '../src/server/free-tier/gateway.ts';
import { freeTierChain } from '../src/server/free-tier/providers.ts';
import type { FreeProvider } from '../src/server/free-tier/router.ts';

const args = process.argv.slice(2);
const flag = (name: string, fallback: string) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? (args[index + 1] ?? fallback) : fallback;
};

const requests = Number(flag('requests', '1'));
const only = flag('providers', '')
  .split(',')
  .filter(Boolean);
const prompt = flag('prompt', 'Reply with the single word: OK');

const chain: readonly FreeProvider[] = only.length
  ? freeTierChain.filter((provider) => only.includes(provider.name))
  : freeTierChain;

type Handler = (request: unknown, reply: unknown) => Promise<unknown>;
const handlers: Record<string, Handler> = {};
const app = {
  post(path: string, handler: Handler) {
    handlers[`POST ${path}`] = handler;
  },
  get(path: string, handler: Handler) {
    handlers[`GET ${path}`] = handler;
  },
};

const gateway = registerFreeTierGateway(app as never, { chain, cache: false });
const handler = handlers['POST /v1/chat/completions']!;

function makeReply() {
  const reply = {
    statusCode: 200,
    headers: {} as Record<string, string>,
    code(status: number) {
      reply.statusCode = status;
      return reply;
    },
    header(name: string, value: string) {
      reply.headers[name] = value;
      return reply;
    },
    type() {
      return reply;
    },
    send(body: unknown) {
      return {
        status: reply.statusCode,
        headers: reply.headers,
        body: typeof body === 'string' ? body : JSON.stringify(body),
      };
    },
  };
  return reply;
}

const usedBefore = () =>
  new Map([...gateway.state.entries()].map(([name, entry]) => [name, entry.dayCount]));

const results = [];
for (let index = 0; index < requests; index++) {
  const before = usedBefore();
  const body = { messages: [{ role: 'user', content: prompt }], max_tokens: 128 };
  const started = performance.now();
  const result = (await handler({ body }, makeReply())) as {
    status: number;
    headers: Record<string, string>;
    body: string;
  };
  const elapsedMs = Math.round(performance.now() - started);
  let parsed: any;
  try {
    parsed = JSON.parse(result.body);
  } catch {
    parsed = undefined;
  }
  // Attribution is internal: the provider that served is the one whose day
  // counter moved. No response header names it.
  const after = usedBefore();
  const servedBy =
    [...after.entries()].find(([name, count]) => count > (before.get(name) ?? 0))?.[0] ?? null;
  results.push({
    request: index + 1,
    servedBy,
    httpStatus: result.status,
    elapsedMs,
    reply: parsed?.choices?.[0]?.message?.content ?? null,
    error:
      result.status >= 300 ? String(parsed?.error?.message ?? result.body).slice(0, 300) : undefined,
  });
}

const state = [...gateway.state.entries()].map(([name, entry]) => ({
  provider: name,
  usedLastMinute: entry.minuteCount,
  lastStatus: entry.lastStatus ?? null,
  cooldownUntil: entry.cooldownUntil ? new Date(entry.cooldownUntil).toISOString() : null,
  authRejected: entry.authRejectedAt ? new Date(entry.authRejectedAt).toISOString() : null,
}));

const statusHandler = handlers['GET /v1/free-tier/status'];
const status = statusHandler ? await statusHandler({}, {}) : undefined;

gateway.close();
console.log(
  JSON.stringify(
    {
      chain: chain.map((provider) => ({
        name: provider.name,
        model: provider.model,
        keyEnv: provider.keyEnv ?? null,
        configured: !provider.keyEnv || Boolean(process.env[provider.keyEnv]),
      })),
      results,
      state,
      statusEndpoint: status,
    },
    null,
    2,
  ),
);
