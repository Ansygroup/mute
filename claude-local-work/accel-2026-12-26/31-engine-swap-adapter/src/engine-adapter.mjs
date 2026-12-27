// Original engine-swap adapter. Sits at the existing channel seam:
// ChannelOptions.submit in src/server/channels.ts, wired in composition.ts
// to userMessages.submit. Channels, inbox/outbox, approvals and turn
// creation stay exactly as they are; the new engine only plans, builds a
// small context card, and records an evolution trace around that call.
import { createHash } from 'node:crypto';

const ZERO_WIDTH = /[​-‏‪-‮⁠﻿]/g;
const RISK = /(ادفع|حوّل|حول|اشتري|اشترِ|انشر|نشر|ابعت فلوس|pay|payment|buy|publish|transfer|checkout)/i;

export function normalize(text) {
  return String(text ?? '')
    .replace(ZERO_WIDTH, '')
    .replace(/[إأآ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

const hash = (s) => createHash('sha256').update(s).digest('hex');

export function createEngineSwap({
  enabled = false,
  legacySubmit,
  kernel, // { plan({channel,text,normalized}) -> {route,refs:[{path,line,sha}]} }
  evolution, // { record(trace) } quiet-evolution gate sink; never auto-applies
  cacheTtlMs = 60_000,
  cacheMaxBytes = 1_048_576,
  cardMaxBytes = 4096,
  now = () => Date.now(),
} = {}) {
  if (typeof legacySubmit !== 'function') throw new TypeError('legacySubmit required');
  const cache = new Map(); // key -> {card, bytes, at}
  let cacheBytes = 0;
  const inFlight = new Map(); // sourceId -> Promise<turnId>
  const cardsByTurn = new Map();
  const stats = { legacy: 0, planned: 0, cacheHits: 0, fallbacks: 0, risk: 0, deduped: 0 };

  function cacheGet(key) {
    const hit = cache.get(key);
    if (!hit) return undefined;
    if (now() - hit.at > cacheTtlMs) {
      cache.delete(key);
      cacheBytes -= hit.bytes;
      return undefined;
    }
    cache.delete(key);
    cache.set(key, hit); // LRU touch
    return hit.card;
  }
  function cachePut(key, card) {
    const bytes = Buffer.byteLength(JSON.stringify(card));
    if (bytes > cacheMaxBytes) return;
    while (cacheBytes + bytes > cacheMaxBytes && cache.size) {
      const [oldKey, old] = cache.entries().next().value;
      cache.delete(oldKey);
      cacheBytes -= old.bytes;
    }
    cache.set(key, { card, bytes, at: now() });
    cacheBytes += bytes;
  }

  // Exact ChannelOptions.submit signature; returns turnId like the legacy path.
  async function submit(
    text,
    sourceId,
    client,
    channel,
    messageId,
    answer,
    replyToMessageId,
    attachments,
    onInserted,
    stopSignal,
  ) {
    const legacy = () => {
      stats.legacy += 1;
      return legacySubmit(
        text, sourceId, client, channel, messageId, answer,
        replyToMessageId, attachments, onInserted, stopSignal,
      );
    };
    if (!enabled) return legacy();
    if (stopSignal?.aborted) throw stopSignal.reason ?? new Error('aborted');
    if (sourceId && inFlight.has(sourceId)) {
      stats.deduped += 1;
      return inFlight.get(sourceId);
    }
    const work = (async () => {
      const started = now();
      const normalized = normalize(text);
      const risky = RISK.test(normalized);
      if (risky) stats.risk += 1;
      // Scope the cache to channel+conversation source: a card built for one
      // sender must never be served to another.
      const key = hash(`${channel}\n${sourceId ?? messageId}\n${normalized}`);
      let card = cacheGet(key);
      let route = card ? 'cache' : 'legacy';
      if (card) stats.cacheHits += 1;
      if (!card && kernel?.plan && !answer && !attachments?.length) {
        try {
          const plan = await kernel.plan({ channel, text, normalized, risky });
          const refs = (plan?.refs ?? []).slice(0, 32);
          card = { route: plan?.route ?? 'kernel', refs, risky };
          while (Buffer.byteLength(JSON.stringify(card)) > cardMaxBytes && card.refs.length)
            card.refs.pop();
          route = card.route;
          stats.planned += 1;
          cachePut(key, card);
        } catch {
          stats.fallbacks += 1; // kernel failure never blocks the channel
          card = undefined;
          route = 'legacy-fallback';
        }
      }
      // Turn creation, approvals and delivery remain the legacy path's job.
      // Risky work is never executed by the kernel; it only gets planned.
      const turnId = await legacy();
      if (card) cardsByTurn.set(turnId, card);
      evolution?.record?.({
        sourceId, channel, route, risky,
        cardBytes: card ? Buffer.byteLength(JSON.stringify(card)) : 0,
        ms: now() - started, ok: true,
      });
      return turnId;
    })();
    if (sourceId) {
      inFlight.set(sourceId, work);
      work.finally(() => inFlight.delete(sourceId)).catch(() => {});
    }
    return work;
  }

  // Wraps the existing prepareMemory hook (composition.ts -> memoryRecall).
  // Trims the legacy brief to a byte budget; fabricates nothing.
  function wrapPrepareMemory(legacyPrepare, budgetBytes = 8192) {
    return async (context, execution, canContinue) => {
      const brief = await legacyPrepare(context, execution, canContinue);
      if (!brief || !enabled) return brief;
      const out = { ...brief, messages: [...(brief.messages ?? [])] };
      while (out.messages.length && Buffer.byteLength(JSON.stringify(out)) > budgetBytes) {
        out.messages.pop();
        out.truncated = true;
      }
      return out;
    };
  }

  return { submit, wrapPrepareMemory, stats, cardForTurn: (id) => cardsByTurn.get(id) };
}
