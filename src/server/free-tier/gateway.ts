import { createHash } from 'node:crypto';
import { providerErrorInReply } from './reply-error.ts';
import { browserUserAgent } from './providers.ts';
import { Readable } from 'node:stream';
import type { FastifyInstance } from 'fastify';
import {
  RETIRED_MS,
  createRouterState,
  describeChain,
  isFailoverStatus,
  isInvalidModelFailure,
  isRetiredModel,
  pickRoute,
  requestFit,
  sizeRefused,
  requestSize,
  providerConfigured,
  providerKeys,
  keyState,
  recordOutcome,
  recordTokens,
  setLocalAvailable,
  type FreeProvider,
  type Route,
  type RouterState,
  soonestReported,
} from './router.ts';
import { chainForDifficulty, freeTierChain } from './providers.ts';
import { firstContentMsFor, roadBudget } from './budget.ts';
import type { LocalModelStatus } from '../../ports/local-model.ts';
import { newestAsk } from './ask-text.ts';
import type { CredentialKeyStore } from '../../ports/key-store.ts';
import { hydrateProviderKeys, openProviderKey, sealProviderKey } from './keys.ts';
import { reviewAnswerBody } from '../reply-review.ts';
import { journalRequest, journalRouting } from '../request-journal.ts';
import { requestDifficulty } from '../../shared/request-difficulty.ts';
import { createMemoryStore, type FreeTierStore } from './state-store.ts';
import { noteProviderLimit } from '../../shared/provider-limit.ts';
import { REQUEST_OVER_BUDGET, fitRequestBody } from '../../shared/request-budget.ts';
import {
  noKeyForSizeBody,
  unreadableSizeBody,
  sizeRefusalBody,
  sizeRefusalPhrase,
  sizeRefusalWhileBusyBody,
  noFitBody,
} from '../../shared/free-tier.ts';
import { finalProviderBody } from '../../shared/provider-request.ts';

/**
 * One message for every provider-side failure. The model layer is internal:
 * callers never see a provider name, a model id, a status code or a quota.
 * Attribution and the upstream status go to the server log only.
 */
export const unavailableBody = () => ({
  error: {
    message: 'The assistant is unavailable right now. Please try again in a moment.',
    type: 'service_unavailable',
    code: 'unavailable',
  },
});

/**
 * The refusal for a request nobody may serve: no provider is reachable, or none of the
 * reachable ones may see a conversation marked sensitive. It names the reason and the two
 * things the owner can do, because "try again in a moment" is false here: nothing changes
 * until a key is added or the conversation stops being marked sensitive. The same rule as
 * `unavailableBody` holds: no provider name, model id, status code or quota.
 */
/**
 * The earliest moment a provider that may see this conversation is free again.
 *
 * A chain whose providers are all cooling is not the same as a chain with nothing to use: the
 * First case has a time, and telling the owner "add a key" when the answer is "in nine minutes"
 * Is both wrong and unhelpful.
 */
export function soonestAvailable(
  chain: readonly FreeProvider[],
  state: RouterState,
  now: number,
): number | undefined {
  let soonest: number | undefined;
  for (const provider of chain) {
    for (const key of providerKeys(provider)) {
      const until = keyState(state, provider, key, now).cooldownUntil;
      if (until > now && (soonest === undefined || until < soonest)) soonest = until;
    }
  }
  return soonest;
}

/** One clear sentence with the wait, for a chain that is cooling rather than unconfigured. */
export const coolingBody = (minutes: number) => ({
  error: {
    message: `Every provider that can answer is busy right now. Try again in about ${minutes} minute${minutes === 1 ? '' : 's'}.`,
    type: 'service_unavailable',
    code: 'cooling',
  },
});

/** How many different providers one request may walk to. Two roads, then the turn says so. */
export const maxProvidersPerRequest = 2;

/**
 * The refusal after every road has been tried: which roads, in order, and the wait if one named
 * one. The owner reads this, so it states what happened instead of apologising for it.
 */
export const triedBody = (
  tried: readonly string[],
  coolingFor: number,
  size?: { chars: number; largest?: { name: string; requestChars: number }; roads: number },
  reasoningOnly: readonly string[] = [],
) => ({
  error: {
    message: tried.length
      ? reasoningOnly.length >= tried.length
        ? `Every provider thought about this and none wrote an answer: ${tried.join(', then ')}. Try again, or add a key in Settings to give the next turn another road.`
        : `Every provider was tried once and none answered: ${tried.join(', then ')}.${
            size
              ? ` This request was ${sizeRefusalPhrase(size.chars, size.largest)}, so ${size.roads} free road${size.roads === 1 ? '' : 's'} could not take it and ${size.roads === 1 ? 'was' : 'were'} never asked.`
              : ''
          }${
            coolingFor > 0
              ? ` Every provider that can answer is busy right now. Try again in about ${Math.ceil(coolingFor / 60_000)} minute${Math.ceil(coolingFor / 60_000) === 1 ? '' : 's'}.`
              : size
                ? ' Shorten the message to give the next turn another road, or add a key in Settings.'
                : ' Add a key in Settings to give the next turn another road.'
          }`
      : 'Nothing could answer this message: no provider that may see this conversation is available.',
    type: 'service_unavailable',
    code: 'exhausted',
  },
});

export const noRouteBody = () => ({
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

/** How long one request may spend walking the chain before it answers with what it has. */
export const REQUEST_BUDGET_MS = 25_000;

/**
 * How long one reply waits for a chain that is cooling before it says so. The cooldown behind it
 * is seconds, so a short wait turns most of these into a reply instead of a sentence about being
 * busy. The wait is inside the request budget and happens once.
 */
export const COOLING_WAIT_MS = 8_000;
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
/**
 * How often a road that is cooling is asked one light question anyway.
 *
 * A provider in cooldown is skipped by `pickRoute`, so without this it could not come back before
 * Its window ran out however healthy it had become. Measured 2026-12-15: pollinations answered in
 * 252 ms at 07:06 and refused with a 400 later that morning, so an intermittent refusal must not
 * Keep a working road out. One probe every six hours ignores the cooldown; a probe that answers
 * Clears it through `recordOutcome`, and the road is back in the chain.
 */
export const COLD_PROBE_MS = 6 * 60 * 60_000;

/** Owner-side only: the app's access check guards everything under /api. */
export const STATUS_PATH = '/api/free-tier/status';
/** Where the page saves and removes a provider key. */
export const KEYS_PATH = '/api/free-tier/keys';
/** A key is tested by asking the provider for content; this is how long it may take. */
const KEY_TEST_TIMEOUT_MS = 20_000;
/**
 * What a sealed key is bound to. One owner per install, which is the assumption the vault itself
 * makes; if that changes, this is the one place that has to learn the owner's id.
 */
const KEY_OWNER = 'owner';

const PROBE_HISTORY_MS = 24 * 60 * 60_000;

/**
 * A probe's reason code as a sentence the owner can read.
 *
 * The router records short codes ("auth", "quota") because they are compared and counted; a page
 * that shows the code is showing the router's vocabulary, which is the one thing the person
 * looking at it does not need. The code stays in the payload beside the sentence, so nothing that
 * filters on it loses its footing.
 */
function probeSentence(reason: string | undefined): string | undefined {
  switch (reason) {
    case 'auth':
      return 'The provider refused the key.';
    case 'quota':
      return 'The provider says the quota is used up.';
    case 'billing':
      return 'The provider says billing is not set up.';
    case 'server':
      return 'The provider failed on its side.';
    case 'network':
      return 'The provider could not be reached.';
    case 'retired':
      return 'The provider no longer serves this model.';
    case 'empty':
      return 'The provider answered, but with no content.';
    case 'error-reply':
      return 'The provider answered with its own error.';
    case 'request-shape':
      return 'The provider refused the shape of our request.';
    case 'not-running':
      return 'The model is not running on this computer.';
    default:
      return undefined;
  }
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
/** The one model id a caller uses; the provider behind it is never named. */
export const FREE_TIER_MODEL = 'free-tier';

/** How much assistant text is held back before it is released, so a name split across two
 *  upstream chunks is still whole when it is scanned. */
const STREAM_HOLDBACK = 64;

/**
 * How long a stream may run without one character of content before it is a failed call.
 *
 * A provider can open a stream, write reasoning tokens and stop. Measured 2026-12-15 on main
 * 0e27ac0a: gpt-oss-120b streamed 88 tokens and zero characters in 519 ms, the call was recorded
 * `status=ok`, the chain never moved, and the owner read "I couldn't finish this". Across the logs
 * on hand that day, 18 of 129 successful calls carried no content at all.
 *
 * The wait is bounded by the attempt's own ceiling: the slowest real first content delta measured
 * on the keyless roads was 1.8 s (pollinations, 2026-12-14), and a reply whose first word arrives
 * after 8 s cannot land inside the 25 s request budget anyway.
 */
export const FIRST_CONTENT_MS = ATTEMPT_TIMEOUT_MS;

/**
 * How many idle windows a stream that is still reasoning may have.
 *
 * Reasoning is progress: a model that is thinking has not gone quiet, and the absolute deadline
 * called it a dead provider at eight seconds. So each reasoning chunk resets the idle window. The
 * ceiling is what keeps that from becoming a stream that never ends - four windows, 32 s, and then
 * the chain moves. Raising the window alone would only make a dead provider slower to report.
 */
export const REASONING_CEILING_FACTOR = 4;

/*
 * Measured 2026-12-31 on the model Mute ships, Qwen3.5-0.8B through llama.cpp, default settings: a
 * 200 whose content is empty and whose reasoning_content is 3,383 characters, at temperature 0 (a
 * repetition loop) and 3,404 at 0.7 (sensible thinking, no answer inside the budget). With
 * chat_template_kwargs enable_thinking false the content arrives immediately. So an empty content
 * field is that model's default, not a broken road: the local road has to stop asking it to think
 * or read what it thought, and this deadline is only what keeps Mute from calling either a dead
 * provider in the meantime.
 */

/** True when an SSE chunk carries reasoning, which is work rather than silence. */
export function carriesReasoning(text: string): boolean {
  for (const line of text.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('data:')) continue;
    const payload = trimmed.slice(5).trim();
    if (!payload || payload === '[DONE]') continue;
    try {
      const parsed = JSON.parse(payload) as {
        choices?: Array<{
          delta?: { reasoning_content?: unknown; reasoning?: unknown; thinking?: unknown };
        }>;
      };
      const delta = parsed.choices?.[0]?.delta;
      for (const value of [delta?.reasoning_content, delta?.reasoning, delta?.thinking])
        if (typeof value === 'string' && value.length > 0) return true;
    } catch {
      continue;
    }
  }
  return false;
}

/**
 * The first content string in a chunk, which is what a reply that is only an error consists of.
 * Returns an empty string when the chunk carries reasoning or nothing at all.
 */
export function firstContent(text: string): string {
  for (const line of text.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('data:')) continue;
    const payload = trimmed.slice(5).trim();
    if (!payload || payload === '[DONE]') continue;
    try {
      const parsed = JSON.parse(payload) as {
        choices?: Array<{ delta?: { content?: unknown }; message?: { content?: unknown } }>;
      };
      const choice = parsed.choices?.[0];
      const content = choice?.delta?.content ?? choice?.message?.content;
      if (typeof content === 'string' && content.length > 0) return content;
    } catch {
      continue;
    }
  }
  return '';
}

/**
 * The assistant's answer inside a whole JSON body.
 *
 * A road that answers one object instead of a stream puts the answer at
 * `choices[0].message.content`. Reading the body as text handed the whole envelope - ids, usage,
 * finish_reason - to the caller as if the model had said it, and the agent layer then read the
 * envelope as an unconfirmed claim and printed it twice. A body that is not a chat completion is
 * returned unchanged, so a plain text answer still passes through.
 */
export function answerTextOf(body: string): string {
  const trimmed = body.trim();
  if (!trimmed.startsWith('{')) return body;
  try {
    const parsed = JSON.parse(trimmed) as {
      choices?: Array<{ message?: { content?: unknown }; delta?: { content?: unknown } }>;
    };
    const choice = parsed.choices?.[0];
    // A chat completion whose content is null or missing is an empty answer, not a body to pass
    // through: that is the "200 with reasoning and no content" case, and handing the envelope on
    // would make an empty call look like an answer.
    if (Array.isArray(parsed.choices))
      return typeof (choice?.message?.content ?? choice?.delta?.content) === 'string'
        ? ((choice?.message?.content ?? choice?.delta?.content) as string)
        : '';
  } catch {
    // Not JSON: the body is the answer.
  }
  return body;
}

/** True when an SSE chunk carries at least one character of the assistant's answer. */
export function carriesContent(text: string): boolean {
  for (const line of text.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('data:')) continue;
    const payload = trimmed.slice(5).trim();
    if (!payload || payload === '[DONE]') continue;
    try {
      const parsed = JSON.parse(payload) as {
        choices?: Array<{
          delta?: { content?: unknown; tool_calls?: unknown };
          message?: { content?: unknown; tool_calls?: unknown };
        }>;
      };
      const choice = parsed.choices?.[0];
      const content = choice?.delta?.content ?? choice?.message?.content;
      if (typeof content === 'string' && content.length > 0) return true;
      // A tool call is the answer for a tool-first assistant. Mute sends its compact declarations
      // with the local turn, so a model that answers by calling one streams `tool_calls` and no
      // text at all; counting only text made that reply indistinguishable from a silent provider,
      // and the turn failed over with the call thrown away. Measured 2027-01-01 on a clean Windows
      // install of 0.10.30: every call of the first turn to the bundled model read "no content".
      const calls = choice?.delta?.tool_calls ?? choice?.message?.tool_calls;
      if (Array.isArray(calls) && calls.length > 0) return true;
    } catch {
      continue;
    }
  }
  return false;
}

/**
 * Reads the upstream stream until it carries one character of content, and hands back a stream
 * that replays what was read and then continues with the rest.
 *
 * Sending the headers as soon as they arrive is what made an empty stream unrecoverable: by the
 * time the content turned out to be missing, the answer was already on the wire and the free
 * tier's one call was spent. The buffer is capped, and a stream that only reasons is abandoned at
 * `deadlineMs` rather than held open.
 */
export async function untilContent(
  body: ReadableStream<Uint8Array>,
  deadlineMs = FIRST_CONTENT_MS,
  /**
   * The longest the whole wait may run, reasoning or not. The caller passes what is left of the
   * request budget, so a stream that reasons cannot outlive the turn it is answering.
   */
  ceilingMs = deadlineMs * REASONING_CEILING_FACTOR,
): Promise<{
  content: boolean;
  errorReply: string | null;
  /** The stream reasoned and never wrote an answer. Not the same as a provider that said nothing. */
  reasoningOnly: boolean;
  stream: ReadableStream<Uint8Array>;
}> {
  const reader = body.getReader();
  const buffered: Uint8Array[] = [];
  const decoder = new TextDecoder();
  let seen = '';
  let content = false;
  let errorReply: string | null = null;
  let reasoningOnly = false;
  const ceiling = Date.now() + Math.max(deadlineMs, ceilingMs);
  let deadline = Math.min(Date.now() + deadlineMs, ceiling);
  const expired = Symbol('deadline');
  for (;;) {
    const left = deadline - Date.now();
    if (left <= 0) break;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const read = await Promise.race([
      reader.read(),
      new Promise<typeof expired>((resolve) => {
        timer = setTimeout(() => resolve(expired), left);
      }),
    ]);
    if (timer) clearTimeout(timer);
    if (read === expired) break;
    if (read.done) break;
    if (!read.value) continue;
    buffered.push(read.value);
    const chunk = decoder.decode(read.value, { stream: true });
    seen += chunk;
    if (carriesContent(seen)) {
      content = true;
      errorReply = providerErrorInReply(firstContent(seen));
      break;
    }
    // Thinking is progress, so it buys another window, up to the ceiling. A stream that is silent
    // still expires on the window it was given.
    if (carriesReasoning(chunk)) {
      reasoningOnly = true;
      deadline = Math.min(Date.now() + deadlineMs, ceiling);
    }
    // Reasoning arrives in small chunks; the cap keeps a long one from growing the buffer.
    if (seen.length > 8_192) seen = seen.slice(-8_192);
  }
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of buffered) controller.enqueue(chunk);
    },
    async pull(controller) {
      try {
        const { done, value } = await reader.read();
        if (done) controller.close();
        else if (value) controller.enqueue(value);
      } catch (error) {
        controller.error(error);
      }
    },
    cancel(reason) {
      return reader.cancel(reason);
    },
  });
  return { content, errorReply, reasoningOnly: reasoningOnly && !content, stream };
}

/** Replaces every leak term in a piece of assistant text with the caller's alias. */
function scrubText(text: string, terms: readonly string[], alias: string) {
  return terms.reduce((value, term) => {
    const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return value.replace(new RegExp(escaped, 'gi'), alias);
  }, text);
}

/**
 * A streamed answer is relayed as the provider writes it: each chunk goes to the caller
 * immediately, with the provider's model name replaced by the caller's alias so a stream
 * never names the provider either.
 *
 * The assistant's own text is held back by `STREAM_HOLDBACK` characters and scanned before
 * it is released, because a provider's name split across two upstream chunks is only whole
 * inside the held tail. Only `delta.content` is rewritten: a line that does not parse as
 * JSON, and every field other than the assistant text, pass through as they arrived, so a
 * tool call split across chunks reaches the caller intact.
 */
export function relayStream(
  body: ReadableStream<Uint8Array>,
  providerModel: string,
  alias: unknown,
  leakTerms: readonly string[] = [],
): AsyncIterable<Buffer> {
  const name = typeof alias === 'string' && alias ? alias : 'mute';
  const terms = [...new Set([providerModel, ...leakTerms])].filter(
    (term) => typeof term === 'string' && term.length > 3,
  );
  return (async function* () {
    const reader = body.getReader();
    const decoder = new TextDecoder();
    let pending = '';
    let buffer = '';
    const release = (delta: Record<string, unknown>, content: string) => {
      const line = { choices: [{ index: 0, delta: { ...delta, content }, finish_reason: null }] };
      return `data: ${JSON.stringify(line)}\n\n`;
    };
    // One complete SSE line in, at most one line out. The line keeps its shape with its
    // Assistant text trimmed to what may be released; the rest stays in the held tail.
    const take = (line: string): string => {
      const text = line.split(providerModel).join(name);
      const trimmed = text.trim();
      if (!trimmed.startsWith('data:')) return text;
      const payload = trimmed.slice(5).trim();
      if (!payload) return text;
      if (payload === '[DONE]') {
        // The end marker never goes before the text it ends: the held tail is released first.
        if (!pending) return text;
        const held = pending;
        pending = '';
        return `${release({}, scrubText(held, terms, name))}${text}`;
      }
      let parsed: {
        choices?: Array<{
          index?: number;
          delta?: Record<string, unknown>;
          finish_reason?: unknown;
        }>;
      };
      try {
        parsed = JSON.parse(payload) as typeof parsed;
      } catch {
        return text;
      }
      const choice = parsed?.choices?.[0];
      const delta = choice?.delta;
      const content = delta && typeof delta.content === 'string' ? delta.content : '';
      if (!delta || !content) return text;
      pending += content;
      if (pending.length <= STREAM_HOLDBACK) {
        // Nothing may be released yet, but the rest of the chunk still has to arrive.
        const held = { ...parsed, choices: [{ ...choice, delta: { ...delta, content: '' } }] };
        return `data: ${JSON.stringify(held)}\n\n`;
      }
      const cut = pending.length - STREAM_HOLDBACK;
      const ready = pending.slice(0, cut);
      pending = pending.slice(cut);
      const kept = {
        ...parsed,
        choices: [{ ...choice, delta: { ...delta, content: scrubText(ready, terms, name) } }],
      };
      return `data: ${JSON.stringify(kept)}\n\n`;
    };
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value) continue;
        buffer += decoder.decode(value, { stream: true });
        let lineEnd = buffer.indexOf('\n');
        while (lineEnd >= 0) {
          const line = buffer.slice(0, lineEnd + 1);
          buffer = buffer.slice(lineEnd + 1);
          lineEnd = buffer.indexOf('\n');
          const out = take(line);
          if (out) yield Buffer.from(out, 'utf8');
        }
      }
      if (buffer) {
        const out = take(buffer);
        if (out) yield Buffer.from(out, 'utf8');
      }
      // The tail is released even when the stream ends mid-message, so no held text is lost.
      if (pending) {
        yield Buffer.from(release({}, scrubText(pending, terms, name)), 'utf8');
        pending = '';
      }
    } finally {
      // A caller that stops reading releases the upstream connection instead of leaving it open.
      void reader.cancel().catch(() => {});
    }
  })();
}

export function sanitizeAnswer(text: string, alias: unknown): string {
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(text) as Record<string, unknown>;
  } catch {
    // A plain-text answer is wrapped, not passed through: the caller is an OpenAI-compatible
    // client and reads a chat completion. Handing it bare text made `request.json()` throw
    // "Unexpected identifier" on a reply the gateway had already decided was good.
    parsed = { choices: [{ message: { role: 'assistant', content: text } }] };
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

/**
 * A mean that reports nothing, rather than zero, before the first sample arrives.
 * Zero would read as an instant reply in the status payload.
 */
function mean(sumMs: number, count: number): number | null {
  return count === 0 ? null : Math.round(sumMs / count);
}

/**
 * Which tier an attempt belongs to. A provider with a key environment variable is a keyed
 * attempt even when the key is a free one; the keyless tier is the one that answers without
 * a key at all, and it is the tier a slow reply falls back to.
 */
function attemptClass(provider: FreeProvider): 'keyed' | 'keyless' {
  return provider.keyEnv ? 'keyed' : 'keyless';
}

/** How long a reply may run before the keyed retry stops being worth its own latency. */
const KEYED_RETRY_BUDGET_MS = 8_000;

/**
 * The keyed provider to retry at the moment a reply would land on the keyless tier, or
 * undefined when the retry must not be taken. The rules are the owner's: one retry per
 * reply, never a provider this reply already tried, never one still inside a cooldown (the
 * wait would be the owner's latency, and a 429 re-asked at once is a 429 again), and never
 * once the reply has already spent the budget.
 */
export function keyedRetryRoute(
  chain: readonly FreeProvider[],
  landing: number,
  state: RouterState,
  attempted: readonly string[],
  requestStartedAt: number,
  now = Date.now(),
  options: { allowOptIn?: boolean; ownerContent?: boolean } = {},
): Route | undefined {
  if (now - requestStartedAt >= KEYED_RETRY_BUDGET_MS) return undefined;
  // Only the keyed providers the chain puts above the keyless one it is about to use: the
  // Order the chain states is the owner's, and the retry restores that order, it does not
  // Override it.
  const keyed = chain
    .slice(0, Math.max(0, landing))
    .filter((provider) => attemptClass(provider) === 'keyed' && !attempted.includes(provider.name));
  return pickRoute(keyed, state, now, options);
}

/**
 * The chain this request is tried in, given the providers that can take its size.
 *
 * A hard request takes the strong free models first, so the answer is not cut short by the
 * smallest one; everything else keeps the owner's order. This never adds or removes a provider,
 * so a request that could not be served before still cannot be served now.
 */
/**
 * The body as it will be sent, with an empty `tools` array removed. The rule itself lives in
 * `finalProviderBody` so both roads get it; this helper is the one the gateway's test reads.
 *
 * Measured 2026-12-17 against text.pollinations.ai with model `openai-fast`: no `tools` key is a
 * 200, and `tools: []` is a 400 "Invalid model or alias: \"openai/gpt-6-luna:classic\"" - the same
 * body, a different answer, and a message that names a model instead of the field it refused. That
 * 400 read as our own bad model name through a whole soak leg (69 turns, 0 answers), so the empty
 * array is dropped before the provider sees it. A real tool list is untouched.
 */

/**
 * The body as it leaves for this provider.
 *
 * Pollinations' keyless road refuses a body that carries a `tools` field at all, not only an empty
 * one, and it answers "Invalid model or alias", which names a model instead of the field it
 * refused. Measured 2026-12-18 on the first-run acceptance run: the same body with a real tool
 * list was a 400 in 1194 ms, and the same body without `tools` is a 200. The keyless road has no
 * working tools anyway, so the field is dropped there and nowhere else: a keyed provider, and
 * every other provider, sends exactly what it sent before.
 */

/**
 * The reason as the log should read it.
 *
 * A 400 that names a model is the provider refusing the body we sent, not a bad model name and not
 * a shape problem in the abstract, so the log says `body-rejected` and carries how many tools the
 * body held: that is the field pollinations refuses, and the next reader should not have to
 * reconstruct it from a message about a model.
 */
function loggedReason(
  reason: string | undefined,
  status: number,
  body: Record<string, unknown>,
  timedOut: boolean,
  dropped: string[] = [],
): string {
  if (timedOut) return 'timeout';
  if (status === 400 && Array.isArray(body.tools))
    return `body-rejected tools=${body.tools.length}`;
  if (status === 400 && dropped.length) return `body-rejected dropped=${dropped.join(',')}`;
  if (reason === 'request-shape') return 'body-rejected';
  return reason ?? 'unknown';
}

/**
 * The keyless road refuses a system message with the same 400 it uses for a bad model name:
 * Measured 2026-12-18 against text.pollinations.ai, the same conversation with one system message
 * Is a 400 and without it is a 200. So the instruction is folded into the first message that is
 * Not a system one, which keeps its meaning and drops the role the road will not take.
 */
function foldSystemMessages(messages: unknown): unknown {
  if (!Array.isArray(messages)) return messages;
  const isSystem = (message: unknown): boolean =>
    Boolean(message) &&
    typeof message === 'object' &&
    (message as { role?: unknown }).role === 'system';
  const parts = messages.filter(isSystem) as Array<{ content?: unknown }>;
  if (parts.length === 0) return messages;
  const instruction = parts
    .map((part) => (typeof part.content === 'string' ? part.content.trim() : ''))
    .filter(Boolean)
    .join('\n\n');
  const rest = messages.filter((message) => !isSystem(message));
  if (!instruction) return rest;
  const first = rest[0] as { role?: unknown; content?: unknown } | undefined;
  if (!first || typeof first.content !== 'string') {
    return [{ role: 'user', content: instruction }, ...rest];
  }
  return [{ ...first, content: instruction + '\n\n' + first.content }, ...rest.slice(1)];
}

export function outboundBody(
  body: Record<string, unknown>,
  provider: { name: string },
  secret: string | undefined,
): Record<string, unknown> {
  // The roads whose envelope we normalize. flm is here for one reason: it accepts both names for
  // The output budget, and sending the older one makes the budget visible on the call line, which
  // Is what a truncated answer needs to be explained.
  const normalized = provider.name === 'pollinations' || provider.name === 'flm';
  if (!normalized || secret) return body;
  if (provider.name === 'flm') {
    // No budget is sent at all: the app carries a budget declared for a named model, and this road
    // Chooses the model itself, so that number means nothing here. Measured 2026-12-18: with the
    // App's budget the reply arrived in 1.4 s and ended at the limit (the page said the response
    // Was cut off), and the provider's own default is 2,048 output tokens when the field is absent.
    const { max_completion_tokens: _flmBudget, max_tokens: _flmTokens, ...flmRest } = body;
    return flmRest;
  }
  // The tool fields go together: measured 2026-12-18 against text.pollinations.ai with model
  // Openai-fast, a body carrying tool_choice auto and no tools at all is the same 400 Invalid
  // Model or alias that a real tool list gets. Dropping only tools left that field behind and the
  // First-run acceptance run still refused, which is the defect this closes: the road has no
  // Tools, so it sends nothing that describes them.
  if (
    !('tools' in body) &&
    !('tool_choice' in body) &&
    !('parallel_tool_calls' in body) &&
    !('stream' in body) &&
    !('stream_options' in body) &&
    !('store' in body) &&
    !('max_completion_tokens' in body) &&
    !('max_tokens' in body) &&
    !(
      Array.isArray(body.messages) &&
      body.messages.some(
        (message) =>
          Boolean(message) &&
          typeof message === 'object' &&
          (message as { role?: unknown }).role === 'system',
      )
    )
  ) {
    return body;
  }
  // Streaming goes too: measured 2026-12-18, a body with stream true is the same 400 Invalid model
  // Or alias on this road, whatever the alias. The answer is asked for whole and the caller still
  // Receives a stream, because the reply is relayed as one event below. Store goes for the same
  // Reason: measured on the same endpoint, a body with store false is refused with that message
  // While the same body without it answers 200. This road refuses any field it does not know.
  const {
    tools: _tools,
    tool_choice: _choice,
    parallel_tool_calls: _parallel,
    stream: _stream,
    stream_options: _streamOptions,
    store: _store,
    max_completion_tokens: _completionTokens,
    max_tokens: _tokens,
    ...rest
  } = body;
  // The budget goes too, under both names. Measured 2026-12-21 against text.pollinations.ai with
  // Model openai, 47 s apart so the road's 45-second window cannot explain it: the same body with
  // Max_tokens 512 is a 400 Invalid model or alias, and without it a 200. The older name this road
  // Was believed to know is refused exactly like the newer one, so no budget is sent at all, the
  // Way the flm road sends none, and the road's own default applies.
  return { ...rest, messages: foldSystemMessages(rest.messages) };
}

export function withoutEmptyTools(body: Record<string, unknown>): Record<string, unknown> {
  if (!Array.isArray(body.tools) || body.tools.length > 0) return body;
  const { tools: _dropped, ...rest } = body;
  return rest;
}

export function routeChainFor(
  body: Record<string, unknown>,
  fitting: readonly FreeProvider[],
): readonly FreeProvider[] {
  return chainForDifficulty(requestDifficulty(newestAsk(body)).difficulty, fitting);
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
    /**
     * Ceiling for the whole request, in milliseconds. Nine providers at eight seconds each is
     * Seventy-two seconds before the owner is told anything; this stops the walk and answers.
     */
    requestBudgetMs?: number;
    /**
     * The model Mute installs and runs itself, as the diagnostics read it. The type is the
     * provider's own rather than a copy of its shape: two declarations of one callback is how the
     * gateway and the install drift apart, and the compiler cannot see the drift until they do.
     */
    localModel?: () => LocalModelStatus;
    /**
     * The secure store the owner's provider keys are sealed with. Absent means keys can only come
     * from the environment, and the page says so instead of writing them somewhere else.
     */
    keyStore?: CredentialKeyStore;
  } = {},
): FreeTierGateway {
  const chain = options.chain ?? freeTierChain;
  const fetchFn = options.fetchFn ?? fetch;
  const attemptTimeoutMs = options.attemptTimeoutMs ?? ATTEMPT_TIMEOUT_MS;
  const requestBudgetMs = options.requestBudgetMs ?? REQUEST_BUDGET_MS;
  const store = options.store ?? createMemoryStore();
  const state = createRouterState();
  const cache = new Map<string, CacheEntry>();
  const cacheOn = options.cache !== false;

  const keyStore = options.keyStore;
  /** Re-read the sealed keys into the map the router consults. Never logs a key or its ciphertext. */
  const refreshKeys = async () => {
    if (!keyStore?.configured) return;
    try {
      const key = await keyStore.getKey();
      const rows = await store.keys();
      const opened: Array<readonly [string, string]> = [];
      for (const row of rows) {
        try {
          opened.push([
            row.provider,
            openProviderKey(key, KEY_OWNER, row.provider, row.ciphertext),
          ]);
        } catch {
          // A row that will not open belongs to another owner or was written by another store.
          // Skipping it leaves the provider reading as "no key", which is the truth the page shows.
          console.warn(`[free-tier] a stored key for ${row.provider} did not open; ignoring it`);
        }
      }
      hydrateProviderKeys(opened);
    } catch (error) {
      console.warn(`[free-tier] could not read stored keys: ${(error as Error).message}`);
    }
  };

  /**
   * Test a key the owner just entered, by asking the provider for an answer.
   *
   * A 200 is not the test: tonight's keyless road answered 200 with reasoning and no content, and
   * a key saved on that evidence would show as working while never answering a question. The test
   * is the same one the turn needs - did content come back.
   */
  const testKey = async (provider: FreeProvider, secret: string) => {
    const started = performance.now();
    let status = 0;
    let text = '';
    try {
      const response = await fetchFn(`${provider.baseUrl}/chat/completions`, {
        method: 'POST',
        headers: authHeaders(secret, provider),
        body: JSON.stringify(
          outboundBody(
            {
              model: provider.model,
              messages: [{ role: 'user', content: 'Reply with the word OK.' }],
              max_tokens: 8,
            },
            provider,
            secret,
          ),
        ),
        signal: AbortSignal.timeout(KEY_TEST_TIMEOUT_MS),
      });
      status = response.status;
      text = await response.text();
    } catch {
      return { ok: false as const, reason: 'The provider did not answer.' };
    }
    const answer = answerTextOf(text).trim();
    if (status >= 200 && status < 300 && answer)
      return { ok: true as const, latencyMs: Math.round(performance.now() - started) };
    return {
      ok: false as const,
      reason:
        status >= 200 && status < 300
          ? 'The provider answered, but with no content.'
          : `The provider refused the key (status ${status}).`,
    };
  };

  const authHeaders = (secret?: string, provider?: FreeProvider) => {
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    if (secret) headers.authorization = `Bearer ${secret}`;
    // Groq refuses a non-browser client with 403 code 1010, so its calls carry a browser's own UA.
    if (provider?.browserUserAgent) headers['user-agent'] = browserUserAgent;
    return headers;
  };

  /** One tiny request per chain step: a model the provider no longer serves leaves the chain. */
  const probeProvider = async (provider: FreeProvider, ignoreCooldown = false) => {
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
    // A cooling road is normally skipped, which is the point of a cooldown. The one exception is
    // The cold probe: it asks anyway, so a provider that came back is not kept out by our window.
    const route =
      pickRoute([provider], state, Date.now(), {
        allowOptIn: true,
        ownerContent: false,
      }) ?? (ignoreCooldown ? coldRoute(provider) : undefined);
    if (!route) return;
    let status = 0;
    let text = '';
    const started = performance.now();
    try {
      const response = await fetchFn(`${provider.baseUrl}/chat/completions`, {
        method: 'POST',
        headers: authHeaders(route.key.secret, route.provider),
        body: JSON.stringify(
          outboundBody(
            {
              model: provider.model,
              messages: [{ role: 'user', content: 'ping' }],
              max_tokens: 1,
            },
            provider,
            route.key.secret,
          ),
        ),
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

  /** The route a cooling provider would take if its cooldown were ignored, for one probe only. */
  const coldRoute = (provider: FreeProvider): Route | undefined => {
    const key = providerKeys(provider)[0];
    if (!key) return undefined;
    return { provider, key, state: keyState(state, provider, key, Date.now()) };
  };

  const lastColdProbe = new Map<string, number>();
  const probeChain = async () => {
    for (const provider of chain) {
      if (!providerConfigured(provider)) continue;
      const live = pickRoute([provider], state, Date.now(), {
        allowOptIn: true,
        ownerContent: false,
      });
      if (!live) {
        const last = lastColdProbe.get(provider.name) ?? 0;
        if (Date.now() - last < COLD_PROBE_MS) continue;
        lastColdProbe.set(provider.name, Date.now());
      }
      await probeProvider(provider, !live);
    }
  };

  void refreshKeys();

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

  // How replies walked the chain, counted since this server started. A reply that needed a
  // Second provider is the number that explains a slow answer, and the per-provider counts
  // Say which hop it fell to. The payload is owner-side only, under the same status path.
  const hopStats = {
    since: Date.now(),
    requests: 0,
    attempts: 0,
    failures: 0,
    multiHop: 0,
    byProvider: new Map<string, number>(),
    attemptsByClass: { keyed: 0, keyless: 0 },
    ttft: {
      keyedSumMs: 0,
      keyedCount: 0,
      keylessSumMs: 0,
      keylessCount: 0,
      e2eSumMs: 0,
      e2eCount: 0,
    },
  };

  // A compatible connection asks the endpoint what it serves before it can be selected.
  // Without this list the app reads the connection as having no usable model at all, and
  // Every turn stops before it is sent.
  app.get('/v1/free-tier/models', async () => ({
    object: 'list',
    data: [{ id: FREE_TIER_MODEL, object: 'model', created: 0, owned_by: 'mute' }],
  }));

  /**
   * The ceiling the gateway itself has to fit, before any provider is chosen.
   *
   * A request that leaves the runtime is trimmed by the budget on its way out, but a
   * connection pointed at this gateway never makes that call: the gateway is the endpoint,
   * so the same fit has to run here, on the way in, before a provider is asked to take it.
   */
  const inboundCeiling = () =>
    chain
      // A road that cannot carry a turn publishes a ceiling that describes what it refuses, not
      // What it takes. Fitting every inbound turn to the keyless road's 27 characters trimmed
      // Each real turn to 27 and then refused it with the over-budget sentence, before a keyed
      // Provider that could take the whole thing was asked.
      .filter((provider) => provider.carriesTurn !== false)
      .reduce<number>(
        (lowest, provider) => Math.min(lowest, provider.requestChars ?? lowest),
        // The fit target may never sit above the gateway's own hard limit. A provider ceiling
        // Higher than REQUEST_SIZE_LIMIT would trim a body into the band between the two, and the
        // Oversized check would then refuse a request the gateway had just spent work fitting.
        REQUEST_SIZE_LIMIT,
      );

  // The gateway has its own path on purpose. At /v1/chat/completions it would collide with
  // The app's inbound OpenAI-compatible API, and a connection pointing at this server would
  // Run a turn inside a turn (which refuses at the 16,000-character turn budget) instead of
  // Reaching a provider.
  app.post('/v1/free-tier/chat/completions', async (request, reply) => {
    let body = (request.body ?? {}) as Record<string, unknown>;
    // A body over the lowest provider ceiling is fitted here, and a body that still does not
    // Fit is refused with the runtime's own plain sentence instead of a provider's refusal.
    const ceiling = inboundCeiling();
    const fitted = Number.isFinite(ceiling)
      ? fitRequestBody(JSON.stringify(body), ceiling)
      : undefined;
    if (fitted) {
      console.warn(
        `[free-tier] trimmed inbound ${fitted.dropped} message(s) and ${fitted.droppedTools.length} tool(s) ${fitted.before} -> ${fitted.after} characters of ${fitted.cap}`,
      );
      if (fitted.overCap)
        return reply
          .code(413)
          .type('application/json')
          .send({ error: { message: REQUEST_OVER_BUDGET } });
      body = JSON.parse(fitted.body) as Record<string, unknown>;
    }
    const raw = JSON.stringify(body);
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
    const size = requestSize(body);
    /*
     * A shape the counter cannot read is answered here, before a road is picked: the size of zero it
     * would otherwise report fits every road, and the one road that can take the least would be sent
     * a request nobody measured.
     */
    if (size.unreadable)
      return reply.code(503).type('application/json').send(unreadableSizeBody(size.unreadable));
    const tooBig = chain
      .map((provider) => [provider.name, requestFit(provider, size)] as const)
      .filter(([, reason]) => reason);
    if (tooBig.length)
      console.warn(
        `[free-tier] skipped for size: ${tooBig.map(([name, reason]) => `${name} (${reason})`).join('; ')}`,
      );
    /*
     * The sentence for a request the roads refused on its length, and the status that goes with it.
     * Two endings reach it, and they must not say different things: every road refusing before the
     * walk starts, and the walk ending with no road left to try. With no key at all, the missing key
     * is the constraint and the size is only why the free road could not stand in for it: a person
     * who cannot shorten a request into the free road's ceiling is being sent to do something that
     * cannot work. Measured 2026-12-25 on a keyless install.
     */
    const sizeRefusal = (ceiling: { name: string; requestChars: number } | undefined) =>
      !chain.some((provider) => provider.keyEnv && providerConfigured(provider))
        ? {
            code: 503,
            body: noKeyForSizeBody(
              ceiling,
              chain.some((provider) => provider.local),
            ),
          }
        : { code: 413, body: sizeRefusalBody(size.chars, ceiling) };
    // Every road refused the request on its size. That is not a provider being busy and the answer
    // must not say it is: no wait makes a request smaller. The sentence names the size and the
    // largest road, which are the two numbers that make the next step obvious.
    if (chain.length && sizeRefused(chain, size).length === chain.length) {
      const largest = chain
        .filter((provider) => provider.requestChars)
        .sort((a, b) => (b.requestChars ?? 0) - (a.requestChars ?? 0))[0];
      const ceiling = largest
        ? { name: largest.name, requestChars: largest.requestChars! }
        : undefined;
      const refusal = sizeRefusal(ceiling);
      return reply.code(refusal.code).type('application/json').send(refusal.body);
    }
    /*
     * The roads that refused this request on its size, and the largest of their ceilings. They are
     * carried into the walk below: a request the free roads cannot take used to end as "every
     * provider is busy", which sends the owner to wait for a size that never changes.
     */
    const sizeRefusals = chain
      .filter((provider) => provider.requestChars && size.chars > provider.requestChars)
      .map((provider) => ({ name: provider.name, requestChars: provider.requestChars! }));
    const largestRefused = sizeRefusals.reduce<{ name: string; requestChars: number } | undefined>(
      (largest, road) =>
        largest === undefined || road.requestChars > largest.requestChars ? road : largest,
      undefined,
    );
    const ask = newestAsk(body);
    // The class is taken once here so the routing line and the chain order agree on it.
    const askDifficulty = requestDifficulty(ask).difficulty;
    // Why the provider that answered got the request, from what this handler did: one attempt is
    // The primary, a later one is the fallback, and the keyed retry is named as itself.
    const routingReason = () =>
      keyedRetryTaken ? 'keyed-retry' : attempted.length > 1 ? 'fallback' : 'primary';
    // A held-out set has to come from real traffic, so the request is kept when the deployment
    // Names a journal file. The reply does not wait for it and never fails because of it.
    void journalRequest(ask);
    const fitting = routeChainFor(
      body,
      chain.filter((provider) => !requestFit(provider, size)),
    );

    /*
     * What the owner reads when the walk ends with no road left and nothing was tried. The size is
     * named whenever a road refused it, because it is the one fact he can act on and no wait
     * changes it; the wait is quoted only when the provider itself named the window.
     */
    const nothingTried = (coolingFor: number) => {
      if (largestRefused && coolingFor > 0) {
        const reported = soonestReported(fitting, state, Date.now());
        return reply
          .code(503)
          .type('application/json')
          .send(
            sizeRefusalWhileBusyBody(
              size.chars,
              largestRefused,
              reported === undefined
                ? undefined
                : { minutes: Math.max(1, Math.ceil((reported - Date.now()) / 60_000)) },
            ),
          );
      }
      /*
       * Every road refused the request's fit, and none of them refused its length: the cause is the
       * road's budget, not a character ceiling, so no size sentence is true here and the key
       * sentence below is not either. Measured on main 2027-01-02: a chain whose only road
       * publishes `tokensPerMinute` and no `requestChars` recorded no size refusal, tried nothing,
       * and told the owner to add a key and to mark the conversation not sensitive.
       */
      if (largestRefused === undefined && tooBig.length > 0 && fitting.length === 0)
        return reply
          .code(413)
          .type('application/json')
          .send(noFitBody(tooBig.map(([, reason]) => String(reason))));
      if (coolingFor > 0)
        return reply
          .code(503)
          .type('application/json')
          .send(coolingBody(Math.ceil(coolingFor / 60_000)));
      /*
       * Nothing was tried and a road refused the size: the length is the cause, and the sentence has
       * to name it. "No provider that may see this conversation" names a privacy gate this handler
       * never consulted, and "mark this conversation as not sensitive" sends the person to change a
       * setting that cannot make a request shorter. This is the ending the shipped chain actually
       * reaches: the early branch above cannot fire there, because the keyed roads publish no
       * ceiling and so never count as refusing the size, while the one keyless road does.
       */
      if (largestRefused) {
        const refusal = sizeRefusal(largestRefused);
        return reply.code(refusal.code).type('application/json').send(refusal.body);
      }
      return reply.code(503).type('application/json').send(noRouteBody());
    };
    const attempted: string[] = [];
    // Roads that reasoned and wrote nothing. Kept apart from the ones that said nothing at all:
    // the first is a model that thought, the second is a provider that failed, and the sentence the
    // owner reads has to tell them apart or it tells them to wait for something that never clears.
    const reasoningOnlyRoads = new Set<string>();
    const requestStartedAt = Date.now();
    // One keyed retry at most per reply, taken only at the moment the reply would land on
    // The keyless tier, and only inside the budget: a provider still cooling down is not
    // Waited for, because that wait is the owner's latency, and a 429 re-asked at once is
    // A 429 again.
    let keyedRetryTaken = false;
    let cooledWaitTaken = false;
    hopStats.requests++;
    for (;;) {
      const ownerContent =
        typeof body.has_owner_content === 'boolean'
          ? body.has_owner_content
          : (options.ownerContent ?? true);
      const pickOptions = { allowOptIn: options.allowOptIn, ownerContent };
      // A provider already asked in this request is not asked again, and the request walks to at
      // Most two roads. Measured 2026-12-14: one client request asked pollinations twice, eight
      // Seconds apart, and got a network failure both times; the second ask bought nothing.
      const untried = fitting.filter((provider) => !attempted.includes(provider.name));
      // Picked once here, because the road decides the budget as well as the route: a model on this
      // computer is not a provider being called out to, and its work is measured in minutes.
      let route = pickRoute(untried, state, Date.now(), pickOptions);
      const budgetMs = roadBudget(route?.provider, requestBudgetMs);
      if (Date.now() - requestStartedAt > budgetMs) {
        console.warn(
          `[free-tier] request budget ${budgetMs}ms spent; tried: ${attempted.join(', ') || 'none'}`,
        );
        return reply.code(503).type('application/json').send(coolingBody(1));
      }
      if (untried.length === 0 || attempted.length >= maxProvidersPerRequest) {
        const soonest = soonestAvailable(fitting, state, Date.now());
        const coolingFor = soonest !== undefined && soonest > Date.now() ? soonest - Date.now() : 0;
        // A chain cooling for a few seconds clears on its own. One bounded wait here is the
        // Difference between a reply and a sentence about being busy.
        if (coolingFor > 0 && !cooledWaitTaken) {
          const waitMs = Math.min(coolingFor, COOLING_WAIT_MS);
          if (waitMs >= 1_000 && Date.now() - requestStartedAt + waitMs <= requestBudgetMs) {
            cooledWaitTaken = true;
            console.warn(
              `[free-tier] every road cooling ${Math.ceil(coolingFor / 1000)}s more; waiting ${waitMs}ms once`,
            );
            await new Promise((resolve) => setTimeout(resolve, waitMs));
            continue;
          }
        }
        console.warn(
          `[free-tier] every road tried; tried: ${attempted.join(', ') || 'none'}${
            coolingFor ? `; cooling ${Math.ceil(coolingFor / 1000)}s more` : ''
          }`,
        );
        // Nothing was tried and nothing fits: the chain has no road for this request at all, so
        // The owner gets the sentence that names what to do about it rather than the one that
        // Describes a walk nobody took.
        if (attempted.length === 0) return nothingTried(coolingFor);
        return reply
          .code(503)
          .type('application/json')
          .send(
            triedBody(
              attempted,
              coolingFor,
              largestRefused
                ? { chars: size.chars, largest: largestRefused, roads: sizeRefusals.length }
                : undefined,
              [...reasoningOnlyRoads],
            ),
          );
      }
      // A personal proxy answering is a fact about the turn, so it is named in the log every time:
      // The share of replies served from a proxy rather than an official free tier is otherwise
      // Invisible.
      if (route?.provider.name === 'flm')
        console.info(`[free-tier] served by flm ${route.provider.model} (personal proxy, keyless)`);
      if (route && attemptClass(route.provider) === 'keyless' && !keyedRetryTaken) {
        const keyed = keyedRetryRoute(
          fitting,
          fitting.indexOf(route.provider),
          state,
          attempted,
          requestStartedAt,
          Date.now(),
          pickOptions,
        );
        if (keyed) {
          keyedRetryTaken = true;
          route = keyed;
        }
      }
      if (!route) {
        // A chain that is cooling and a chain that has nothing for this request fail the same way
        // To the caller, so the log has to tell them apart: one is a wait and the other is a gap.
        const soonest = soonestAvailable(fitting, state, Date.now());
        const coolingFor = soonest !== undefined && soonest > Date.now() ? soonest - Date.now() : 0;
        console.warn(
          `[free-tier] no provider can serve; tried: ${attempted.join(', ') || 'none'}; ${
            coolingFor
              ? `cooling ${Math.ceil(coolingFor / 1000)}s more`
              : 'nothing configured for this request'
          }`,
        );
        void journalRouting({
          difficulty: askDifficulty,
          reason: 'no-provider',
          outcome: 'unavailable',
          durationMs: Date.now() - requestStartedAt,
        });
        if (attempted.length === 0)
          return nothingTried(
            soonest !== undefined && soonest > Date.now() ? soonest - Date.now() : 0,
          );
        if (soonest !== undefined && soonest > Date.now())
          return reply
            .code(503)
            .type('application/json')
            .send(coolingBody(Math.ceil((soonest - Date.now()) / 60_000)));
        return reply.code(503).type('application/json').send(noRouteBody());
      }
      attempted.push(route.provider.name);
      const tier = attemptClass(route.provider);
      hopStats.attempts++;
      hopStats.attemptsByClass[tier]++;
      hopStats.byProvider.set(
        route.provider.name,
        (hopStats.byProvider.get(route.provider.name) ?? 0) + 1,
      );
      // The second attempt is the first time this reply left the provider it started with.
      if (attempted.length === 2) hopStats.multiHop++;
      let status = 0;
      let timedOut = false;
      let text = '';
      let retryAfterMs: number | undefined;
      const callStartedAt = Date.now();
      const wantsStream = body.stream === true;
      let upstream: Response | undefined;
      const sentBody = finalProviderBody(
        outboundBody(
          {
            ...body,
            model: route.provider.model,
            ...(wantsStream ? { stream: true } : {}),
          },
          route.provider,
          route.key.secret,
        ),
        route.provider.model,
      );
      // Which fields the normalizer removed for this road. The keyless road answers a 400 that
      // Names a model instead of the field it refused, so the line carries the list and the next
      // Reader does not have to bisect a body to find the one that was rejected.
      const dropped = Object.keys(body).filter((key) => !(key in sentBody));
      try {
        upstream = await fetchFn(`${route.provider.baseUrl}/chat/completions`, {
          method: 'POST',
          headers: authHeaders(route.key.secret, route.provider),
          body: JSON.stringify(sentBody),
          signal: AbortSignal.timeout(route.provider.attemptTimeoutMs ?? attemptTimeoutMs),
        });
        status = upstream.status;
        const retryAfter = upstream.headers.get('retry-after');
        retryAfterMs = retryAfter
          ? Number(retryAfter) * 1000 || Math.max(0, Date.parse(retryAfter) - Date.now())
          : undefined;
      } catch (error) {
        status = 0;
        timedOut =
          error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError');
      }
      // A stream is answered as soon as the upstream headers arrive: the caller reads each
      // Token as the provider writes it instead of waiting for the whole answer. Nothing is
      // Cached, because a stream is not a body that can be replayed.
      // A road whose normalizer dropped `stream` answers one JSON body, not an SSE stream. Reading
      // that body as SSE found no `data:` lines and reported "no content" for a reply that carried
      // 249 characters - the keyless road does exactly this. The decision follows what was sent,
      // not what the caller asked for.
      const streamingSent = wantsStream && sentBody.stream === true;
      if (streamingSent && status >= 200 && status < 300 && upstream?.body) {
        // The first character of content decides whether this stream is an answer at all.
        // Nothing has been sent to the caller yet, so an empty one can still fail over.
        // What is left of the request budget is the ceiling: a stream that reasons must not
        // outlive the turn it is answering, or the owner waits past the budget for a busy sentence.
        // The window is the road's own. Eight seconds is the network number, and a model on this
        // computer is allowed 180 s for the whole turn, so it cannot be called dead at eight.
        const firstContentMs = firstContentMsFor(route.provider, FIRST_CONTENT_MS);
        const peeked = await untilContent(
          upstream.body,
          firstContentMs,
          Math.min(
            firstContentMs * REASONING_CEILING_FACTOR,
            budgetMs - (Date.now() - requestStartedAt),
          ),
        );
        if (peeked.reasoningOnly) reasoningOnlyRoads.add(route.provider.name);
        if (!peeked.content || peeked.errorReply) {
          const emptyAt = Date.now();
          hopStats.failures++;
          recordOutcome(
            state,
            route,
            { ok: false, status: 0, emptyStream: true, reasoningOnly: peeked.reasoningOnly },
            emptyAt,
          );
          store.attempt({
            provider: route.provider.name,
            model: route.provider.model,
            keyId: route.key.id,
            ok: false,
            status,
            reason: peeked.errorReply
              ? 'error-reply'
              : peeked.reasoningOnly
                ? 'reasoning-only'
                : 'empty',
            tokens: 0,
            cooldownUntil: route.state.cooldownUntil || undefined,
            at: emptyAt,
          });
          console.warn(
            peeked.errorReply
              ? `[free-tier] call ${route.provider.name} ${route.provider.model} ${status} ${emptyAt - callStartedAt}ms answered an error as the whole reply: ${peeked.errorReply.slice(0, 200)}; failing over`
              : peeked.reasoningOnly
                ? `[free-tier] call ${route.provider.name} ${route.provider.model} ${status} ${emptyAt - callStartedAt}ms reasoned and wrote nothing within the ceiling; failing over`
                : `[free-tier] call ${route.provider.name} ${route.provider.model} ${status} ${emptyAt - callStartedAt}ms stream with no content and no reasoning; failing over`,
          );
          void journalRouting({
            difficulty: askDifficulty,
            provider: route.provider.name,
            model: route.provider.model,
            trainingPolicy: route.provider.trainingPolicy,
            reason: routingReason(),
            outcome: 'empty',
            durationMs: emptyAt - requestStartedAt,
          });
          continue;
        }
        const streamedAt = Date.now();
        const firstTokenMs = streamedAt - callStartedAt;
        if (tier === 'keyed') {
          hopStats.ttft.keyedSumMs += firstTokenMs;
          hopStats.ttft.keyedCount++;
        } else {
          hopStats.ttft.keylessSumMs += firstTokenMs;
          hopStats.ttft.keylessCount++;
        }
        hopStats.ttft.e2eSumMs += streamedAt - requestStartedAt;
        hopStats.ttft.e2eCount++;
        recordOutcome(state, route, { ok: true, status }, streamedAt);
        store.attempt({
          provider: route.provider.name,
          model: route.provider.model,
          keyId: route.key.id,
          ok: true,
          status,
          reason: undefined,
          tokens: 0,
          cooldownUntil: undefined,
          at: streamedAt,
        });
        console.info(
          `[free-tier] call ${route.provider.name} ${route.provider.model} ${status} ${streamedAt - callStartedAt}ms stream budget=${typeof sentBody.max_tokens === 'number' ? sentBody.max_tokens : 'none'}`,
        );
        void journalRouting({
          difficulty: askDifficulty,
          provider: route.provider.name,
          model: route.provider.model,
          trainingPolicy: route.provider.trainingPolicy,
          reason: routingReason(),
          outcome: 'streaming',
          durationMs: streamedAt - requestStartedAt,
        });
        return reply
          .code(status)
          .type('text/event-stream')
          .header('cache-control', 'no-cache')
          .header('x-accel-buffering', 'no')
          .send(
            Readable.from(
              relayStream(
                peeked.stream,
                route.provider.model,
                body.model,
                chain.flatMap((provider) => [provider.name, provider.model]),
              ),
            ),
          );
      }
      if (upstream) text = answerTextOf(await upstream.text());
      const ok = status >= 200 && status < 300;
      const tokens = ok ? tokensFrom(text) : 0;
      const at = Date.now();
      // A failed call is the cost this counter exists for: it is a request that was spent
      // And an attempt the owner waited on, whether or not the chain moved afterwards.
      if (!ok) hopStats.failures++;
      else {
        // A reply that is not a stream arrives whole, so the first token is available when
        // The body is, and that moment is what the owner waited for.
        const firstTokenMs = at - callStartedAt;
        if (tier === 'keyed') {
          hopStats.ttft.keyedSumMs += firstTokenMs;
          hopStats.ttft.keyedCount++;
        } else {
          hopStats.ttft.keylessSumMs += firstTokenMs;
          hopStats.ttft.keylessCount++;
        }
        hopStats.ttft.e2eSumMs += at - requestStartedAt;
        hopStats.ttft.e2eCount++;
      }
      // A 429 is the provider saying "wait", and it is the cause worth naming if this turn ends
      // Without an answer: measured 2026-12-15, four 429s in twenty-three seconds were reported to
      // The owner as a call cap.
      if (status === 429)
        noteProviderLimit({
          provider: route.provider.name,
          model: route.provider.model,
          retryAfterMs,
        });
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
      // One line per attempt: which provider served, how long it took, and why it did not.
      const elapsedMs = at - callStartedAt;
      if (ok)
        console.info(
          `[free-tier] call ${route.provider.name} ${route.provider.model} ${status} ${elapsedMs}ms budget=${typeof sentBody.max_tokens === 'number' ? sentBody.max_tokens : 'none'}`,
        );
      else
        console.warn(
          `[free-tier] call ${route.provider.name} ${route.provider.model} ${status} ${elapsedMs}ms reason=${loggedReason(route.state.lastReason, status, body, timedOut, dropped)} fields=${Object.keys(sentBody).sort().join(',')} dropped=${dropped.join(',') || 'none'} budget=${typeof sentBody.max_tokens === 'number' ? sentBody.max_tokens : 'none'}`,
        );
      if (ok) {
        // Read the reply before it leaves: a provider can answer 200 with its own failure text, or
        // With a draft that repeats itself or stops mid-sentence. The review repairs what it can,
        // Names what it cannot in the log, and a reply with nothing usable left is not sent as an
        // Answer at all. Only finding names and lengths are logged, never the reply's text.
        const reviewed = reviewAnswerBody(text, newestAsk(body));
        if (reviewed.findings.length)
          console.warn(
            `[free-tier] reply review ${route.provider.name}: ${reviewed.findings.map((finding) => finding.name).join(',')} repaired=${reviewed.repaired} chars=${reviewed.text.length}`,
          );
        // Nothing at all is the emptiest answer there is: a body whose only text was reasoning
        // arrives here as an empty string, and it must fail over like any other empty call.
        if (reviewed.unusable || !reviewed.text.trim()) {
          // A 200 with nothing usable in it is a failed attempt, not the end of the request. It used
          // To answer 502 here, which spent the turn on the first road while the others were untried:
          // The same defect as an empty stream, with the opposite mistake.
          recordOutcome(state, route, { ok: false, status: 0, emptyStream: true }, at);
          store.attempt({
            provider: route.provider.name,
            model: route.provider.model,
            keyId: route.key.id,
            ok: false,
            status,
            reason: 'empty',
            tokens,
            cooldownUntil: route.state.cooldownUntil || undefined,
            at,
          });
          console.warn(
            `[free-tier] call ${route.provider.name} ${route.provider.model} ${status} ${at - callStartedAt}ms answer unusable (${reviewed.findings.map((finding) => finding.name).join(',')}), failing over`,
          );
          void journalRouting({
            difficulty: askDifficulty,
            provider: route.provider.name,
            model: route.provider.model,
            trainingPolicy: route.provider.trainingPolicy,
            reason: routingReason(),
            outcome: 'empty',
            durationMs: Date.now() - requestStartedAt,
          });
          continue;
        }
        const answer = sanitizeAnswer(reviewed.text, body.model);
        // The caller asked for a stream and this road answered whole. It still gets a stream: one
        // Event carrying the answer and the end marker, so a streaming client reads the shape it
        // Always reads instead of a JSON body it never asked for.
        if (wantsStream) {
          // The stream carries the answer itself, not the envelope around it: a client reading
          // SSE expects the model's words in the delta.
          const whole = reviewed.text;
          // The end marker alone is not an end: a streaming reader waits for a chunk that carries
          // `finish_reason`, and without it the turn failed with "Stream ended without
          // finish_reason (HTTP 200)" after the answer had already arrived. The last chunk says the
          // answer is finished, then the terminator.
          const frame = `data: ${JSON.stringify({
            choices: [{ index: 0, delta: { content: whole }, finish_reason: null }],
          })}\n\ndata: ${JSON.stringify({
            choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
          })}\n\ndata: [DONE]\n\n`;
          return reply
            .code(status)
            .type('text/event-stream')
            .header('cache-control', 'no-cache')
            .header('x-accel-buffering', 'no')
            .send(frame);
        }
        if (cacheOn) {
          cache.set(key, { at, status, body: answer });
          if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value!);
        }
        void journalRouting({
          difficulty: askDifficulty,
          provider: route.provider.name,
          model: route.provider.model,
          trainingPolicy: route.provider.trainingPolicy,
          reason: routingReason(),
          outcome: 'ok',
          durationMs: Date.now() - requestStartedAt,
        });
        return reply.code(status).type('application/json').send(answer);
      }
      console.warn(
        `[free-tier] ${route.provider.name} key ${route.key.id} answered ${status}: ${text.slice(0, 200)}`,
      );
      // A provider that refuses its own model name is not the caller's fault, so the request
      // Walks on to the next road instead of ending here.
      if (!isFailoverStatus(status) && !isInvalidModelFailure(status, text)) {
        void journalRouting({
          difficulty: askDifficulty,
          provider: route.provider.name,
          model: route.provider.model,
          trainingPolicy: route.provider.trainingPolicy,
          reason: routingReason(),
          outcome: 'unavailable',
          durationMs: Date.now() - requestStartedAt,
        });
        return reply.code(502).type('application/json').send(unavailableBody());
      }
    }
  });

  // Owner-side only. Everything under /api is behind the access key the app
  // Installs, so a customer or an anonymous request never reaches this payload,
  // Which does name providers and models.
  /*
   * Save a provider key, after proving it answers.
   *
   * The key is tested by the same measure a turn uses - did content come back - and only a key that
   * passed is sealed and stored. A refusal is reported as a refusal, never saved as a key that might
   * work later: the page shows what works, not what has been configured.
   */
  app.post(KEYS_PATH, async (request, reply) => {
    const body = (request.body ?? {}) as { provider?: unknown; key?: unknown };
    const name = typeof body.provider === 'string' ? body.provider.trim() : '';
    const secret = typeof body.key === 'string' ? body.key.trim() : '';
    const provider = chain.find((entry) => entry.name === name);
    if (!provider) return reply.code(404).send({ error: { message: 'Unknown provider.' } });
    if (!secret) return reply.code(400).send({ error: { message: 'A key is required.' } });
    if (!keyStore?.configured)
      return reply
        .code(503)
        .send({ error: { message: 'The secure key store is not configured on this install.' } });
    const outcome = await testKey(provider, secret);
    // The test is a health check like any other, so it is recorded as one: the page's row then
    // says what this provider did the last time it was asked, whichever way it went.
    store.probe({
      provider: provider.name,
      model: provider.model,
      ok: outcome.ok,
      status: outcome.ok ? 200 : 0,
      reason: outcome.ok ? undefined : outcome.reason,
      latencyMs: outcome.ok ? outcome.latencyMs : undefined,
      at: Date.now(),
    });
    if (!outcome.ok) return reply.code(200).send({ state: 'rejected', reason: outcome.reason });
    await store.saveKey(
      provider.name,
      sealProviderKey(await keyStore.getKey(), KEY_OWNER, provider.name, secret),
    );
    await refreshKeys();
    return reply
      .code(200)
      .send({ state: 'working', model: provider.model, latencyMs: outcome.latencyMs });
  });

  /*
   * Retest a key that is already stored.
   *
   * A key can stop working without the owner touching it - a provider rotates it, changes the
   * model behind it, or starts refusing it. Without this the only way to learn that is to paste the
   * key again, which is asking someone to redo the work to find out about ours. The stored key is
   * used, the answer decides the state, and a failure leaves the key exactly where it was: a key
   * that worked yesterday is still the owner's, and the page's job is to say what happened, not to
   * delete his account because a provider had a bad minute.
   */
  app.post(`${KEYS_PATH}/test`, async (request, reply) => {
    const body = (request.body ?? {}) as { provider?: unknown };
    const name = typeof body.provider === 'string' ? body.provider.trim() : '';
    const provider = chain.find((entry) => entry.name === name);
    if (!provider) return reply.code(404).send({ error: { message: 'Unknown provider.' } });
    if (!keyStore?.configured)
      return reply
        .code(503)
        .send({ error: { message: 'The secure key store is not configured on this install.' } });
    const stored = (await store.keys()).find((row) => row.provider === name);
    if (!stored)
      return reply
        .code(404)
        .send({ error: { message: 'There is no key stored for this provider.' } });
    let secret: string;
    try {
      secret = openProviderKey(await keyStore.getKey(), KEY_OWNER, name, stored.ciphertext);
    } catch {
      return reply
        .code(409)
        .send({ error: { message: 'The stored key could not be opened on this install.' } });
    }
    const outcome = await testKey(provider, secret);
    store.probe({
      provider: provider.name,
      model: provider.model,
      ok: outcome.ok,
      status: outcome.ok ? 200 : 0,
      reason: outcome.ok ? undefined : outcome.reason,
      latencyMs: outcome.ok ? outcome.latencyMs : undefined,
      at: Date.now(),
    });
    return reply
      .code(200)
      .send(
        outcome.ok
          ? { state: 'working', model: provider.model, latencyMs: outcome.latencyMs }
          : { state: 'rejected', reason: outcome.reason },
      );
  });

  app.delete(KEYS_PATH, async (request, reply) => {
    const body = (request.body ?? {}) as { provider?: unknown };
    const name = typeof body.provider === 'string' ? body.provider.trim() : '';
    if (!chain.some((entry) => entry.name === name))
      return reply.code(404).send({ error: { message: 'Unknown provider.' } });
    await store.removeKey(name);
    await refreshKeys();
    return reply.code(200).send({ state: 'no key' });
  });

  app.get(STATUS_PATH, async () => {
    const history = await store.probes(Date.now() - PROBE_HISTORY_MS, 100);
    const now = Date.now();
    const lastByProvider = new Map<string, (typeof history)[number]>();
    for (const probe of history)
      if (!lastByProvider.has(probe.provider)) lastByProvider.set(probe.provider, probe);
    const rows = describeChain(chain, state, now).map((provider) => {
      // Whether a provider has a key is read now, not when the chain was built: a key entered on
      // the page has to change this row without a restart.
      // A row is not a provider: ProviderReport carries name and model, and none of the fields
      // providerConfigured reads (devOnly, keyEnv, needs), so falling back to the row would have
      // answered 'configured' for a provider nobody checked. describeChain maps over the chain, so
      // every row's provider is in it; if that ever stops being true this fails instead of guessing.
      const source = chain.find((entry) => entry.name === provider.name);
      if (!source)
        throw new Error(`describeChain reported ${provider.name}, which is not in the chain`);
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
        /*
         * Four states, because three of them would lie. "No key" means there is nothing to try.
         * "Untested" means a key is there and nobody has asked it anything - which is the truth for
         * a key that came from the environment, and it tells the reader the one thing they can do:
         * press test. "Rejected" is a claim about a key that was tried and failed, and it is only
         * said when that happened.
         */
        state: !providerConfigured(source)
          ? 'no key'
          : !last
            ? 'untested'
            : last.ok
              ? 'working'
              : 'rejected',
        lastCheckedAt: last ? new Date(last.at).toISOString() : undefined,
        lastLatencyMs: last?.latencyMs ?? undefined,
        lastProbeStatus: last?.status ?? undefined,
        lastProbeReason: last?.reason ?? undefined,
        // The same fact in words. The page shows this; the code above is for anything that filters.
        lastProbeSentence: probeSentence(last?.reason),
      };
    });
    return {
      providers: rows,
      // What Mute installed for itself, when it did: the road above says whether it answers, and
      // this says why it does not.
      localModel: options.localModel?.() ?? null,
      counts: rows.reduce<Record<string, number>>((totals, row) => {
        totals[row.health] = (totals[row.health] ?? 0) + 1;
        return totals;
      }, {}),
      chain: {
        since: new Date(hopStats.since).toISOString(),
        requests: hopStats.requests,
        attempts: hopStats.attempts,
        failures: hopStats.failures,
        multiHop: hopStats.multiHop,
        byProvider: Object.fromEntries(hopStats.byProvider),
        attemptsByClass: { ...hopStats.attemptsByClass },
        ttft: {
          keyedMeanMs: mean(hopStats.ttft.keyedSumMs, hopStats.ttft.keyedCount),
          keylessMeanMs: mean(hopStats.ttft.keylessSumMs, hopStats.ttft.keylessCount),
          e2eMeanMs: mean(hopStats.ttft.e2eSumMs, hopStats.ttft.e2eCount),
        },
      },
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
