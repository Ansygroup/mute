import { createHash } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import {
  RETIRED_MS,
  createRouterState,
  describeChain,
  isFailoverStatus,
  isRetiredModel,
  pickRoute,
  providerConfigured,
  recordOutcome,
  recordTokens,
  setLocalAvailable,
  type FreeProvider,
  type RouterState,
} from './router.ts';
import { freeTierChain } from './providers.ts';
import { createMemoryStore, type FreeTierStore } from './state-store.ts';

/**
 * One message for every provider-side failure. The model layer is internal:
 * callers never see a provider name, a model id, a status code or a quota.
 * Attribution and the upstream status go to the server log only.
 */
export const unavailableBody = () => ({
  error: {
    message: 'The assistant is unavailable right now. Please try again in a moment.',
    type: 'service_unavailable',
    code: 'model_unavailable',
  },
});

interface CacheEntry {
  at: number;
  status: number;
  body: string;
}

const CACHE_TTL_MS = 10 * 60_000;
const CACHE_MAX = 200;
const PROBE_TIMEOUT_MS = 20_000;

export interface FreeTierGateway {
  state: RouterState;
  close(): void;
}

function tokensFrom(text: string): number {
  try {
    const usage = JSON.parse(text)?.usage;
    const total = Number(usage?.total_tokens);
    if (Number.isFinite(total) && total > 0) return total;
    const parts = Number(usage?.prompt_tokens ?? 0) + Number(usage?.completion_tokens ?? 0);
    return Number.isFinite(parts) && parts > 0 ? parts : 0;
  } catch {
    return 0;
  }
}

/**
 * An OpenAI-compatible chat-completions endpoint that routes across the
 * free-tier chain. Bound inside Mute's existing server (localhost-only
 * installs stay localhost). Provider keys come from environment variables
 * and are forwarded upstream without ever being logged or stored.
 */
export function registerFreeTierGateway(
  app: FastifyInstance,
  options: {
    chain?: readonly FreeProvider[];
    fetchFn?: typeof fetch;
    cache?: boolean;
    store?: FreeTierStore;
    probe?: boolean;
  } = {},
): FreeTierGateway {
  const chain = options.chain ?? freeTierChain;
  const fetchFn = options.fetchFn ?? fetch;
  const store = options.store ?? createMemoryStore();
  const state = createRouterState();
  const cache = new Map<string, CacheEntry>();
  const cacheOn = options.cache !== false;

  const authHeaders = (secret?: string) => {
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    if (secret) headers.authorization = `Bearer ${secret}`;
    return headers;
  };

  /** One tiny request per chain step: a model the provider no longer serves leaves the chain. */
  const probeProvider = async (provider: FreeProvider) => {
    if (provider.local) {
      try {
        const response = await fetchFn(`${provider.baseUrl}/models`, {
          signal: AbortSignal.timeout(2_000),
        });
        setLocalAvailable(state, provider, response.ok);
      } catch {
        setLocalAvailable(state, provider, false);
      }
      return;
    }
    const route = pickRoute([provider], state);
    if (!route) return;
    let status = 0;
    let text = '';
    try {
      const response = await fetchFn(`${provider.baseUrl}/chat/completions`, {
        method: 'POST',
        headers: authHeaders(route.key.secret),
        body: JSON.stringify({
          model: provider.model,
          messages: [{ role: 'user', content: 'ping' }],
          max_tokens: 1,
        }),
        signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
      });
      status = response.status;
      text = await response.text();
    } catch {
      status = 0;
    }
    const ok = status >= 200 && status < 300;
    recordOutcome(state, route, { ok, status, detail: text });
    if (ok) {
      console.info(`[free-tier] self-check ${provider.name} ${provider.model}: ok`);
      return;
    }
    if (isRetiredModel({ ok, status, detail: text })) {
      console.warn(
        `[free-tier] self-check ${provider.name}: model ${provider.model} is gone (${status}); removed from the chain`,
      );
      store.retire({
        provider: provider.name,
        model: provider.model,
        until: Date.now() + RETIRED_MS,
        reason: `self-check ${status}`,
      });
      return;
    }
    console.warn(`[free-tier] self-check ${provider.name} ${provider.model}: ${status}`);
  };

  const probeChain = async () => {
    for (const provider of chain) {
      if (!providerConfigured(provider)) continue;
      await probeProvider(provider);
    }
  };

  if (options.probe !== false)
    void (async () => {
      await store.hydrate(state);
      await probeChain();
    })();

  const localProviders = chain.filter((provider) => provider.local);
  const interval = localProviders.length
    ? setInterval(() => localProviders.forEach((provider) => void probeProvider(provider)), 60_000)
    : undefined;
  interval?.unref?.();

  const cacheKey = (raw: string) => createHash('sha256').update(raw).digest('hex');

  app.post('/v1/chat/completions', async (request, reply) => {
    const body = (request.body ?? {}) as Record<string, unknown>;
    if (body.stream === true)
      return reply
        .code(400)
        .send({ error: { message: 'Streaming is not supported by the free-tier gateway yet.' } });
    const raw = JSON.stringify(body);
    const key = cacheKey(raw);
    if (cacheOn) {
      const hit = cache.get(key);
      if (hit && Date.now() - hit.at < CACHE_TTL_MS) {
        return reply.code(hit.status).type('application/json').send(hit.body);
      }
    }

    const attempted: string[] = [];
    for (;;) {
      const route = pickRoute(chain, state);
      if (!route) {
        console.warn(`[free-tier] no provider can serve; tried: ${attempted.join(', ') || 'none'}`);
        return reply.code(503).type('application/json').send(unavailableBody());
      }
      attempted.push(route.provider.name);
      let status = 0;
      let text = '';
      let retryAfterMs: number | undefined;
      try {
        const upstream = await fetchFn(`${route.provider.baseUrl}/chat/completions`, {
          method: 'POST',
          headers: authHeaders(route.key.secret),
          body: JSON.stringify({ ...body, model: route.provider.model }),
          signal: AbortSignal.timeout(60_000),
        });
        status = upstream.status;
        text = await upstream.text();
        const retryAfter = upstream.headers.get('retry-after');
        retryAfterMs = retryAfter
          ? Number(retryAfter) * 1000 || Math.max(0, Date.parse(retryAfter) - Date.now())
          : undefined;
      } catch {
        status = 0;
      }
      const ok = status >= 200 && status < 300;
      const tokens = ok ? tokensFrom(text) : 0;
      const at = Date.now();
      recordOutcome(state, route, { ok, status, retryAfterMs, detail: text }, at);
      recordTokens(state, route, tokens, at);
      store.attempt({
        provider: route.provider.name,
        model: route.provider.model,
        keyId: route.key.id,
        ok,
        status,
        reason: route.state.lastReason,
        tokens,
        cooldownUntil: route.state.cooldownUntil || undefined,
        at,
      });
      if (ok) {
        if (cacheOn) {
          cache.set(key, { at, status, body: text });
          if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value!);
        }
        return reply.code(status).type('application/json').send(text);
      }
      console.warn(
        `[free-tier] ${route.provider.name} key ${route.key.id} answered ${status}: ${text.slice(0, 200)}`,
      );
      if (!isFailoverStatus(status))
        return reply.code(502).type('application/json').send(unavailableBody());
    }
  });

  app.get('/v1/free-tier/status', async () => ({ providers: describeChain(chain, state) }));

  return { state, close: () => clearInterval(interval) };
}
