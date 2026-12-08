import { createHash, randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import {
  RETIRED_MS,
  createRouterState,
  describeChain,
  isFailoverStatus,
  isRetiredModel,
  pickRoute,
  requestFit,
  requestSize,
  providerConfigured,
  recordOutcome,
  recordTokens,
  setLocalAvailable,
  type FreeProvider,
  type RouterState,
} from './router.ts';
import { freeTierChain } from './providers.ts';
import { REQUEST_OVER_BUDGET, fitRequestBody } from '../../shared/request-budget.ts';
import { createMemoryStore, type FreeTierStore } from './state-store.ts';

/**
 * One message for every provider-side failure. The model layer is internal:
 * callers never see a provider name, a model id, a status code or a quota.
 * Attribution and the upstream status go to the server log only.
 */
export const unavailableBody = () => ({
  error: {
    message:
      'Nothing could answer this message: no provider that may see this conversation is available. Add a free provider key in Settings, or mark this conversation as not sensitive so the keyless free tier may answer it.',
    type: 'service_unavailable',
    code: 'unavailable',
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
/**
 * How long one provider attempt may take before the chain moves to the next one.
 * The owner's measure is a reply in seconds: a provider that hangs must cost the
 * Caller seconds, not a minute, and the next message must not pay for it again.
 */
export const ATTEMPT_TIMEOUT_MS = 8_000;

export interface FreeTierGateway {
  state: RouterState;
  /** Run the health check now instead of waiting for the next scheduled one. */
  probe(): Promise<void>;
  close(): void;
}

/** Health checks run on this cadence for every model in the chain. */
export const PROBE_INTERVAL_MS = 15 * 60_000;

/** Owner-side only: the app's access check guards everything under /api. */
export const STATUS_PATH = '/api/free-tier/status';

const PROBE_HISTORY_MS = 24 * 60 * 60_000;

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
/** The size a free-tier request body may not pass without the server log naming it. */
export const REQUEST_SIZE_LIMIT = 15_500;

/**
 * The log line for a request body over the free-tier budget: its size and the three
 * Blocks that carry most of it. A free tier answers an oversized request with 413 and
 * No detail, so without this line the next 413 is a guess about which part grew.
 */
export function oversizedRequest(raw: string, body: Record<string, unknown> = {}) {
  if (raw.length <= REQUEST_SIZE_LIMIT) return undefined;
  const blocks = Object.entries(body)
    .map(([key, value]) => [key, JSON.stringify(value).length] as const)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([key, size]) => `${key}:${size}`);
  const messages = Array.isArray(body.messages)
    ? body.messages
    : Array.isArray(body.contents)
      ? body.contents
      : [];
  const first = messages.length <= 2 ? ' first message' : '';
  return `[free-tier] oversized${first} request ${raw.length} characters; largest blocks ${blocks.join(' ')}`;
}

/**
 * The answer a customer sees, with the model layer taken out of it.
 * Rebuilt from a whitelist so no upstream field can name a provider or a model:
 * The id is ours, the model is the alias the caller asked for, and the rest is
 * The assistant's own output and the token counts.
 */
export function sanitizeAnswer(text: string, alias: unknown): string {
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(text) as Record<string, unknown>;
  } catch {
    return text;
  }
  const usage = parsed.usage as Record<string, unknown> | undefined;
  const choices = Array.isArray(parsed.choices)
    ? (parsed.choices as Record<string, unknown>[])
    : [];
  const answer: Record<string, unknown> = {
    id: `mute-${createHash('sha256').update(text).digest('hex').slice(0, 24)}`,
    object: 'chat.completion',
    created: typeof parsed.created === 'number' ? parsed.created : Math.floor(Date.now() / 1000),
    model: typeof alias === 'string' && alias ? alias : 'mute',
    // Only the assistant's own output: upstream extras such as a provider's
    // Thought signature name the provider and never reach a caller.
    choices: choices.map((choice) => {
      const message = (choice.message ?? {}) as Record<string, unknown>;
      const kept: Record<string, unknown> = {
        role: typeof message.role === 'string' ? message.role : 'assistant',
        content: message.content ?? '',
      };
      if (message.tool_calls) kept.tool_calls = message.tool_calls;
      if (message.function_call) kept.function_call = message.function_call;
      return {
        index: choice.index ?? 0,
        message: kept,
        finish_reason: choice.finish_reason ?? null,
      };
    }),
  };
  // Usage is rebuilt field by field: providers add their own timings and
  // Reasoning counters that fingerprint the upstream model.
  if (usage) {
    const kept: Record<string, number> = {};
    for (const field of ['prompt_tokens', 'completion_tokens', 'total_tokens']) {
      const value = usage[field];
      if (typeof value === 'number') kept[field] = value;
    }
    answer.usage = kept;
  }
  return JSON.stringify(answer);
}

export function registerFreeTierGateway(
  app: FastifyInstance,
  options: {
    chain?: readonly FreeProvider[];
    fetchFn?: typeof fetch;
    cache?: boolean;
    store?: FreeTierStore;
    probe?: boolean;
    /**
     * Include providers marked opt-in (those that may train on content). Off by
     * default so the gateway never routes owner content to them.
     */
    allowOptIn?: boolean;
    /** What a request without its own marker counts as. Owner content by default. */
    ownerContent?: boolean;
    /** Ceiling for one provider attempt, in milliseconds. */
    attemptTimeoutMs?: number;
  } = {},
): FreeTierGateway {
  const chain = options.chain ?? freeTierChain;
  const fetchFn = options.fetchFn ?? fetch;
  const attemptTimeoutMs = options.attemptTimeoutMs ?? ATTEMPT_TIMEOUT_MS;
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
      let status = 0;
      const localStarted = performance.now();
      try {
        const response = await fetchFn(`${provider.baseUrl}/models`, {
          signal: AbortSignal.timeout(2_000),
        });
        status = response.status;
        setLocalAvailable(state, provider, response.ok);
      } catch {
        setLocalAvailable(state, provider, false);
      }
      const ok = status >= 200 && status < 300;
      store.probe({
        provider: provider.name,
        model: provider.model,
        ok,
        status,
        reason: ok ? undefined : 'not-running',
        latencyMs: Math.round(performance.now() - localStarted),
        at: Date.now(),
      });
      return;
    }
    const route = pickRoute([provider], state, Date.now(), {
      allowOptIn: true,
      ownerContent: false,
    });
    if (!route) return;
    let status = 0;
    let text = '';
    const started = performance.now();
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
    store.probe({
      provider: provider.name,
      model: provider.model,
      ok,
      status,
      reason: ok ? undefined : (route.state.lastReason ?? 'unknown'),
      latencyMs: Math.round(performance.now() - started),
      at: Date.now(),
    });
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

  const scheduled =
    options.probe !== false ? setInterval(() => void probeChain(), PROBE_INTERVAL_MS) : undefined;
  scheduled?.unref?.();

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

  // The id the owner's connection is cataloged under. It names no provider and no
  // Upstream model, which is the whole point of the gateway: a connection that points at
  // It can be created and cataloged without the install knowing what answers behind it.
  const alias = 'mute-free';

  app.get('/v1/models', async () => ({
    object: 'list',
    data: [
      { id: alias, object: 'model', created: 1_700_000_000, owned_by: 'mute' },
    ],
  }));

  /**
   * The words that must never reach the owner, and the scrub that keeps them out.
   *
   * A provider's own name and the id of the model behind the alias are both fingerprints,
   * so both are replaced with the alias. Matching ignores case because a provider writes
   * its own name however it likes.
   */
  const leakTerms = () =>
    chain
      .flatMap((provider) => [provider.name, provider.model])
      .filter((term) => typeof term === 'string' && term.length > 3);
  const scrub = (text: string) =>
    leakTerms().reduce((value, term) => {
      const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      return value.replace(new RegExp(escaped, 'gi'), alias);
    }, text);

  /**
   * How much of the answer is held back before it is released.
   *
   * Streaming is what makes a reply feel fast: the owner reads the first words while the
   * model is still writing. Sanitising the whole answer first would make every reply as
   * slow as its last token. So the stream is relayed as it arrives, with a small tail held
   * back: a provider name split across two upstream chunks is still whole inside the held
   * tail when it is scanned, and nothing leaves the process unscanned.
   */
  const HOLDBACK = 64;

  const writeHead = (reply: { hijack: () => void; raw: any }) => {
    reply.hijack();
    reply.raw.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache',
      connection: 'keep-alive',
    });
  };

  /**
   * Relays an upstream event stream to the owner, scrubbing every span before it is
   * written. Returns the whole answer so the caller can record the outcome and the tokens.
   */
  const relayStream = async (
    reply: { hijack: () => void; raw: any },
    stream: ReadableStream<Uint8Array>,
  ) => {
    writeHead(reply);
    const id = `chatcmpl-${randomUUID()}`;
    const created = Math.floor(Date.now() / 1000);
    const send = (delta: Record<string, unknown>, finish: string | null = null) =>
      reply.raw.write(
        `data: ${JSON.stringify({
          id,
          object: 'chat.completion.chunk',
          created,
          model: alias,
          choices: [{ index: 0, delta, finish_reason: finish }],
        })}\n\n`,
      );
    send({ role: 'assistant' });
    const reader = stream.getReader();
    const decoder = new TextDecoder();
    let raw = '';
    let pending = '';
    let answer = '';
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      raw += decoder.decode(value, { stream: true });
      let lineEnd = raw.indexOf('\n');
      while (lineEnd >= 0) {
        const line = raw.slice(0, lineEnd).trim();
        raw = raw.slice(lineEnd + 1);
        lineEnd = raw.indexOf('\n');
        if (!line.startsWith('data:')) continue;
        const payload = line.slice(5).trim();
        if (!payload || payload === '[DONE]') continue;
        try {
          const parsed = JSON.parse(payload) as {
            choices?: Array<{ delta?: { content?: unknown } }>;
          };
          const piece = parsed?.choices?.[0]?.delta?.content;
          if (typeof piece === 'string' && piece) {
            pending += piece;
            answer += piece;
          }
        } catch {}
      }
      while (pending.length > HOLDBACK) {
        const cut = pending.length - HOLDBACK;
        const release = scrub(pending.slice(0, cut));
        pending = pending.slice(cut);
        if (release) send({ content: release });
      }
    }
    if (pending) send({ content: scrub(pending) });
    send({}, 'stop');
    reply.raw.write('data: [DONE]\n\n');
    reply.raw.end();
    return answer;
  };

  /**
   * A streamed answer for an upstream that answered in one piece. The client still gets
   * the event shape it asked for; the text is scrubbed before it is written.
   */
  const bufferedStream = (reply: { hijack: () => void; raw: any }, answer: string) => {
    let content = '';
    try {
      const parsed = JSON.parse(answer) as { choices?: Array<{ message?: { content?: unknown } }> };
      content = String(parsed?.choices?.[0]?.message?.content ?? '');
    } catch {}
    writeHead(reply);
    const id = `chatcmpl-${randomUUID()}`;
    const created = Math.floor(Date.now() / 1000);
    const chunk = (delta: Record<string, unknown>, finish: string | null) =>
      `data: ${JSON.stringify({
        id,
        object: 'chat.completion.chunk',
        created,
        model: alias,
        choices: [{ index: 0, delta, finish_reason: finish }],
      })}\n\n`;
    reply.raw.write(chunk({ role: 'assistant' }, null));
    if (content) reply.raw.write(chunk({ content }, null));
    reply.raw.write(chunk({}, 'stop'));
    reply.raw.write('data: [DONE]\n\n');
    reply.raw.end();
  };

  /**
   * The ceiling the gateway itself has to fit, before any provider is chosen.
   *
   * A request that leaves the runtime is trimmed by the budget on its way out, but a
   * connection pointed at this gateway never makes that call: the gateway is the endpoint,
   * so the same fit has to run here, on the way in, before a provider is asked to take it.
   * Measured 2026-12-08: an 18,254-character turn with 13,955 characters of messages and
   * the compact 4,183-character tool schema was refused by every provider in the chain and
   * answered 503 at 2.0 s without producing a token.
   */
  const inboundCeiling = () =>
    chain.reduce<number>(
      (lowest, provider) => Math.min(lowest, provider.requestChars ?? lowest),
      Number.POSITIVE_INFINITY,
    );

  app.post('/v1/chat/completions', async (request, reply) => {
    let body = (request.body ?? {}) as Record<string, unknown>;
    // A streamed request is relayed as it arrives, with a held-back tail scanned before
    // Anything is released. See relayStream.
    const wantsStream = body.stream === true;
    let upstreamStreamed = false;
    const ceiling = inboundCeiling();
    const fitted = Number.isFinite(ceiling)
      ? fitRequestBody(JSON.stringify(body), ceiling)
      : undefined;
    if (fitted) {
      console.warn(
        `[free-tier] trimmed inbound ${fitted.dropped} message(s) and ${fitted.droppedTools.length} tool(s) ${fitted.before} -> ${fitted.after} characters of ${fitted.cap}`,
      );
      // A body still over the ceiling after every drop cannot be served by any provider,
      // So it is refused here with the same plain sentence the runtime uses.
      if (fitted.overCap)
        return reply
          .code(413)
          .type('application/json')
          .send({ error: { message: REQUEST_OVER_BUDGET } });
      body = JSON.parse(fitted.body) as Record<string, unknown>;
    }
    const raw = JSON.stringify({ ...body, stream: false });
    const oversized = oversizedRequest(raw, body);
    if (oversized) console.warn(oversized);
    const key = cacheKey(raw);
    if (cacheOn) {
      const hit = cache.get(key);
      if (hit && Date.now() - hit.at < CACHE_TTL_MS) {
        return reply.code(hit.status).type('application/json').send(hit.body);
      }
    }

    // A request bigger than a provider's own ceiling is never sent to it: the
    // Provider answers 413 and the turn loses its answer. The fit is checked
    // Here, before the call, against the size of the body as it will be sent.
    const size = requestSize(raw);
    const tooBig = chain
      .map((provider) => [provider.name, requestFit(provider, size)] as const)
      .filter(([, reason]) => reason);
    if (tooBig.length)
      console.warn(
        `[free-tier] skipped for size: ${tooBig.map(([name, reason]) => `${name} (${reason})`).join('; ')}`,
      );
    const fitting = chain.filter((provider) => !requestFit(provider, size));

    const attempted: string[] = [];
    for (;;) {
      const ownerContent =
        typeof body.has_owner_content === 'boolean'
          ? body.has_owner_content
          : (options.ownerContent ?? true);
      const route = pickRoute(fitting, state, Date.now(), {
        allowOptIn: options.allowOptIn,
        ownerContent,
      });
      if (!route) {
        console.warn(`[free-tier] no provider can serve; tried: ${attempted.join(', ') || 'none'}`);
        return reply.code(503).type('application/json').send(unavailableBody());
      }
      attempted.push(route.provider.name);
      let status = 0;
      let timedOut = false;
      let text = '';
      let retryAfterMs: number | undefined;
      try {
        const upstream = await fetchFn(`${route.provider.baseUrl}/chat/completions`, {
          method: 'POST',
          headers: authHeaders(route.key.secret),
          body: JSON.stringify({ ...body, model: route.provider.model }),
          signal: AbortSignal.timeout(attemptTimeoutMs),
        });
        status = upstream.status;
        if (wantsStream && upstream.ok && upstream.body) {
          upstreamStreamed = true;
          text = await relayStream(reply, upstream.body);
        } else {
          text = await upstream.text();
        }
        const retryAfter = upstream.headers.get('retry-after');
        retryAfterMs = retryAfter
          ? Number(retryAfter) * 1000 || Math.max(0, Date.parse(retryAfter) - Date.now())
          : undefined;
      } catch (error) {
        status = 0;
        timedOut =
          error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError');
      }
      const ok = status >= 200 && status < 300;
      const tokens = ok ? tokensFrom(text) : 0;
      const at = Date.now();
      recordOutcome(state, route, { ok, status, retryAfterMs, detail: text, timedOut }, at);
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
        const answer = sanitizeAnswer(text, body.model);
        if (cacheOn) {
          cache.set(key, { at, status, body: answer });
          if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value!);
        }
        if (wantsStream) {
          // The stream was already relayed as it arrived; the answer above is only for
          // The non-streamed upstream that answered in one piece.
          if (!upstreamStreamed) bufferedStream(reply, answer);
          return reply;
        }
        return reply.code(status).type('application/json').send(answer);
      }
      console.warn(
        `[free-tier] ${route.provider.name} key ${route.key.id} answered ${status}: ${text.slice(0, 200)}`,
      );
      if (!isFailoverStatus(status))
        return reply.code(502).type('application/json').send(unavailableBody());
    }
  });

  // Owner-side only. Everything under /api is behind the access key the app
  // Installs, so a customer or an anonymous request never reaches this payload,
  // Which does name providers and models.
  app.get(STATUS_PATH, async () => {
    const history = await store.probes(Date.now() - PROBE_HISTORY_MS, 100);
    const now = Date.now();
    const lastByProvider = new Map<string, (typeof history)[number]>();
    for (const probe of history)
      if (!lastByProvider.has(probe.provider)) lastByProvider.set(probe.provider, probe);
    const rows = describeChain(chain, state, now).map((provider) => {
      const last = lastByProvider.get(provider.name);
      // Every row says what it can do right now, so a provider that cannot
      // Answer never reads as if it were in the chain.
      const health = !provider.configured
        ? 'unconfigured'
        : provider.retiredUntil
          ? 'retired'
          : !last
            ? 'unchecked'
            : last.ok
              ? 'healthy'
              : 'unreachable';
      return {
        ...provider,
        health,
        lastCheckedAt: last ? new Date(last.at).toISOString() : undefined,
        lastLatencyMs: last?.latencyMs ?? undefined,
        lastProbeStatus: last?.status ?? undefined,
        lastProbeReason: last?.reason ?? undefined,
      };
    });
    return {
      providers: rows,
      counts: rows.reduce<Record<string, number>>((totals, row) => {
        totals[row.health] = (totals[row.health] ?? 0) + 1;
        return totals;
      }, {}),
      lastProbe: history[0]?.at ? new Date(history[0].at).toISOString() : null,
      probeIntervalMs: PROBE_INTERVAL_MS,
      history: history.map((probe) => ({
        provider: probe.provider,
        model: probe.model,
        ok: probe.ok,
        status: probe.status,
        reason: probe.reason ?? null,
        latencyMs: probe.latencyMs ?? null,
        checkedAt: new Date(probe.at).toISOString(),
      })),
    };
  });

  return {
    state,
    probe: probeChain,
    close: () => {
      clearInterval(interval);
      clearInterval(scheduled);
    },
  };
}
