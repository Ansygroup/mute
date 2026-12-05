import { createHash } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import {
  createRouterState,
  isFailoverStatus,
  providerConfigured,
  pickProvider,
  recordOutcome,
  setLocalAvailable,
  type FreeProvider,
  type RouterState,
} from './router.ts';
import { freeTierChain } from './providers.ts';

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

export interface FreeTierGateway {
  state: RouterState;
  close(): void;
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
  } = {},
): FreeTierGateway {
  const chain = options.chain ?? freeTierChain;
  const fetchFn = options.fetchFn ?? fetch;
  const state = createRouterState();
  const cache = new Map<string, CacheEntry>();
  const cacheOn = options.cache !== false;

  const localProviders = chain.filter((provider) => provider.local);
  const probe = async (provider: FreeProvider) => {
    try {
      const response = await fetchFn(`${provider.baseUrl}/models`, {
        signal: AbortSignal.timeout(2_000),
      });
      setLocalAvailable(state, provider, response.ok);
    } catch {
      setLocalAvailable(state, provider, false);
    }
  };
  for (const provider of localProviders) void probe(provider);
  const interval = localProviders.length
    ? setInterval(() => localProviders.forEach((provider) => void probe(provider)), 60_000)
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
      const provider = pickProvider(chain, state);
      if (!provider) {
        console.warn(`[free-tier] no provider can serve; tried: ${attempted.join(', ') || 'none'}`);
        return reply.code(503).type('application/json').send(unavailableBody());
      }
      attempted.push(provider.name);
      const headers: Record<string, string> = { 'content-type': 'application/json' };
      const apiKey = provider.keyEnv ? process.env[provider.keyEnv] : undefined;
      if (apiKey) headers.authorization = `Bearer ${apiKey}`;
      let status = 0;
      let text = '';
      let retryAfterMs: number | undefined;
      try {
        const upstream = await fetchFn(`${provider.baseUrl}/chat/completions`, {
          method: 'POST',
          headers,
          body: JSON.stringify({ ...body, model: provider.model }),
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
      recordOutcome(state, provider, { ok, status, retryAfterMs });
      if (ok) {
        if (cacheOn) {
          cache.set(key, { at: Date.now(), status, body: text });
          if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value!);
        }
        return reply.code(status).type('application/json').send(text);
      }
      console.warn(`[free-tier] ${provider.name} answered ${status}; ${text.slice(0, 200)}`);
      if (!isFailoverStatus(status)) return reply.code(502).type('application/json').send(unavailableBody());
    }
  });

  app.get('/v1/free-tier/status', async () => ({
    providers: chain.map((provider) => {
      const entry = state.get(provider.name);
      return {
        name: provider.name,
        model: provider.model,
        keyless: !provider.keyEnv,
        configured: providerConfigured(provider),
        local: provider.local === true,
        cooldownUntil: entry?.cooldownUntil
          ? new Date(entry.cooldownUntil).toISOString()
          : undefined,
        lastStatus: entry?.lastStatus,
        authRejected: entry?.authRejectedAt
          ? new Date(entry.authRejectedAt).toISOString()
          : undefined,
        usedLastMinute: entry?.minuteCount ?? 0,
        usedToday: entry?.dayCount ?? 0,
      };
    }),
  }));

  return { state, close: () => clearInterval(interval) };
}
