// Proves the model-health loop end to end: a scheduled probe of every model in
// The chain, a model the provider removes dropping out, and the customer still
// Getting an answer with nothing about the failure in it.
// API keys come from the environment; the gateway never logs them.
// Usage: tsx scripts/free-tier-health-proof.ts [--simulate <provider>]

import { STATUS_PATH, registerFreeTierGateway } from '../src/server/free-tier/gateway.ts';
import { freeTierChain } from '../src/server/free-tier/providers.ts';
import { describeChain } from '../src/server/free-tier/router.ts';

const args = process.argv.slice(2);
const flag = (name: string, fallback: string) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? (args[index + 1] ?? fallback) : fallback;
};
const simulate = flag('simulate', 'gemini');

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

// The simulation only touches calls to that one provider: a 404 with
// Model_not_found, which is what a provider that removed a model sends.
let dead = false;
const realFetch = fetch;
const deadHost = freeTierChain.find((provider) => provider.name === simulate)?.baseUrl ?? '';
const fetchFn = (async (input: string, init?: RequestInit) => {
  if (dead && String(input).startsWith(deadHost))
    return new Response(JSON.stringify({ error: { code: 'model_not_found' } }), {
      status: 404,
      headers: { 'content-type': 'application/json' },
    });
  return realFetch(input, init);
}) as typeof fetch;

const gateway = registerFreeTierGateway(app as never, {
  chain: freeTierChain,
  fetchFn,
  cache: false,
});
const chat = handlers['POST /v1/chat/completions']!;
const status = handlers[`GET ${STATUS_PATH}`]!;

function makeReply() {
  const reply = {
    statusCode: 200,
    headers: {} as Record<string, string>,
    code(value: number) {
      reply.statusCode = value;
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

const used = () =>
  new Map(
    describeChain(freeTierChain, gateway.state).map((provider) => [
      provider.name,
      provider.keys.reduce((sum, key) => sum + key.usedToday, 0),
    ]),
  );

const ask = async () => {
  const before = used();
  const started = performance.now();
  const result = (await chat(
    {
      body: {
        messages: [{ role: 'user', content: 'Reply with the single word: OK' }],
        max_tokens: 64,
      },
    },
    makeReply(),
  )) as { status: number; headers: Record<string, string>; body: string };
  const after = used();
  const servedBy =
    [...after.entries()].find(([name, count]) => count > (before.get(name) ?? 0))?.[0] ?? null;
  return {
    status: result.status,
    servedBy,
    elapsedMs: Math.round(performance.now() - started),
    body: result.body,
  };
};

type StatusRow = ReturnType<typeof describeChain>[number] & {
  health: string;
  lastCheckedAt?: string;
  lastLatencyMs?: number;
  lastProbeStatus?: number;
  lastProbeReason?: string;
};

type StatusBody = {
  providers: StatusRow[];
  counts: Record<string, number>;
  lastProbe: string | null;
  probeIntervalMs: number;
  history: {
    provider: string;
    model: string;
    ok: boolean;
    status: number;
    reason: string | null;
    latencyMs: number | null;
    checkedAt: string;
  }[];
};

// Wait for the boot probe to finish, then read the owner-side status payload.
await new Promise((resolve) => setTimeout(resolve, 4_000));
const first = (await status({}, {})) as StatusBody;
const shape = (providers: StatusBody['providers']) =>
  providers.map((provider) => ({
    provider: provider.name,
    model: provider.model,
    health: provider.health,
    lastCheckedAt: provider.lastCheckedAt ?? null,
    lastLatencyMs: provider.lastLatencyMs ?? null,
    retiredUntil: provider.retiredUntil ?? null,
    keys: provider.keys.map((key) => ({
      status: key.lastStatus ?? null,
      reason: key.lastReason ?? null,
    })),
  }));

const before = {
  chain: shape(first.providers),
  counts: first.counts,
  lastProbe: first.lastProbe,
  probeIntervalMs: first.probeIntervalMs,
  history: first.history,
};
const answerBefore = await ask();

// Simulate the provider removing its model, then run the probe the scheduler
// Runs.
dead = true;
const probeStarted = performance.now();
await gateway.probe();
const probeMs = Math.round(performance.now() - probeStarted);
const after = (await status({}, {})) as StatusBody;
const answerAfter = await ask();

const names = [
  'groq',
  'gemini',
  'openrouter',
  'cloudflare',
  'pollinations',
  'ollama',
  'gpt-oss',
  '2.5-flash',
  'ernie',
  'granite',
];
const leaked = names.filter((name) => answerAfter.body.toLowerCase().includes(name));

gateway.close();
console.log(
  JSON.stringify(
    {
      probeIntervalMinutes: first.probeIntervalMs / 60_000,
      before,
      answerBefore,
      simulated: simulate,
      probeMs,
      countsAfter: after.counts,
      chainAfter: shape(after.providers),
      historyAfter: after.history.slice(0, 6),
      answerAfter,
      namesInCustomerAnswer: leaked,
    },
    null,
    2,
  ),
);
