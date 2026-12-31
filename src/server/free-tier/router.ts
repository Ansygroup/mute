import { createHash } from 'node:crypto';

import { keyId, providerKey } from './keys.ts';
import { freePlanBlocked } from './providers.ts';
import { countCharacters, priorRates, tokensFor } from '../../shared/token-estimate.ts';

// Routing core for the free-tier gateway.
// Ordered provider chain with per-key quota counters, per-key cooldowns and
// Retired models. Keys are read from environment variables by name only, and
// Their values never leave this module through an export.

export interface FreeProvider {
  name: string;
  baseUrl: string;
  model: string;
  /** Environment variable holding the API key, or several keys separated by commas. Keyless when absent. */
  keyEnv?: string;
  /**
   * True when the provider is for development only: used when MUTE_DEV_PROVIDERS is 1, never
   * Otherwise, so a trial key cannot become a production dependency by being in the chain.
   */
  devOnly?: boolean;
  /** True when the provider refuses a non-browser client, so its calls carry a browser UA. */
  browserUserAgent?: boolean;
  /** Other environment variables the provider cannot be called without. */
  needs?: readonly string[];
  /** Documented quota estimates (labeled, refined by observed 429s). */
  requestsPerMinute?: number;
  requestsPerDay?: number;
  tokensPerMinute?: number;
  tokensPerDay?: number;
  /**
   * Characters of request body the provider accepts at all, when that is known.
   * Pollinations' own 413 body states 16,000, and measured 2026-12-21 it answered 27
   * Characters and refused 39, so this carries what was measured rather than what a
   * Provider's refusal claims.
   */
  requestChars?: number;
  /**
   * False when the provider cannot carry a whole turn: it takes a short message and refuses
   * Anything longer. Such a road may still be tried last for a short one, and it must not set
   * The size every inbound turn is fitted to. The gateway's inbound ceiling is the lowest
   * Ceiling among the roads that carry a turn, because the keyless road's 27 characters
   * Otherwise trimmed every real turn to 27 and then refused it, before a keyed provider that
   * Could take it was ever asked (measured on the 0.10.18 chain, #1040).
   */
  carriesTurn?: boolean;
  /** True for a local endpoint (e.g. ollama) that may be absent. */
  local?: boolean;
  /**
   * What the provider's own published terms say about training on what it receives.
   * `no` and `yes` are read from those terms and cited on the chain entry; `unknown` means
   * nothing is recorded yet, and it is written out rather than left as a missing field so a
   * reader can see which providers are settled and which are not.
   *
   * It is recorded, not enforced: the owner decided on 2026-12-09 that training on his data
   * does not matter, and the gate that read a flag like this one was removed in #526. The
   * field stays because the fact belongs next to the entry, and a reader should not have to
   * open three providers' terms to learn which ones are settled. Resolving an `unknown` needs
   * a source, not a guess.
   */
  trainingPolicy: 'no' | 'yes' | 'unknown';
  /**
   * Fields this provider needs in the request body on every call, such as the privacy controls
   * OpenRouter accepts. Merged before the model, so they can never replace it.
   */
  requestExtras?: Record<string, unknown>;
  /**
   * False when the endpoint cannot stream: a caller that needs tokens as they arrive
   * must not pick it. Absent means it streams, which every OpenAI-compatible endpoint in
   * the chain does.
   */
  streaming?: boolean;
  /**
   * True when the provider is not part of the default route: it is only used when
   * the caller asks for it explicitly (`allowOptIn`), so content that belongs to the
   * owner's work never reaches a provider that may train on it by default.
   */
  optIn?: boolean;
  /**
   * How long one attempt may take, when the provider needs longer than the shared ceiling.
   * Measured 2026-12-18: the keyless flm endpoint answered in 2.9 s and 5.4 s on two runs and
   * Exceeded the 8 s ceiling on a third, so a ceiling that fits a fast keyed provider does not
   * Fit a slow keyless one carrying a system prompt and a tool list.
   */
  attemptTimeoutMs?: number;
}

export type FailureReason =
  | 'quota'
  | 'auth'
  | 'billing'
  | 'server'
  | 'network'
  | 'retired'
  | 'empty'
  /** A 200 whose whole reply was an error: the provider failed and said so as the answer. */
  | 'error-reply'
  /** Our own request shape was refused: not the provider being busy, so not a cooldown. */
  | 'request-shape'
  /** It reasoned and never wrote an answer. Not a dead provider, so not the same label. */
  | 'reasoning-only';

/** Counters and cooldown for one (provider, model, key) triple. */
export interface KeyState {
  minuteStart: number;
  minuteCount: number;
  dayStart: number;
  dayCount: number;
  tokenMinuteStart: number;
  tokenMinuteCount: number;
  tokenDayStart: number;
  tokenDayCount: number;
  cooldownUntil: number;
  /**
   * The moment the provider itself said it would be back, when it said one. `cooldownUntil` also
   * holds our own defaults, which are a guess about a window nobody named, so a sentence may only
   * quote a wait from here: "about five minutes" invented is the same defect in better words.
   */
  reportedUntil?: number;
  lastStatus?: number;
  lastReason?: FailureReason;
}

export interface RouterState {
  keys: Map<string, KeyState>;
  /** `${provider}|${model}` -> epoch ms until which the model is out of the chain. */
  retired: Map<string, number>;
  /**
   * `${provider}|${model}` -> epoch ms until which every key of that account is
   * skipped. A key variable may hold several keys of one account, and a 402 that
   * names no budget is a fact about the account, not about the one string that was
   * tried: with the cooldown on the key alone, the same request paid a second round
   * trip to learn the same thing about the next key.
   */
  accounts: Map<string, number>;
}

export interface ProviderKey {
  /** Stable, non-reversible id: the first 8 hex of the key's SHA-256. */
  id: string;
  secret?: string;
}

export interface Route {
  provider: FreeProvider;
  key: ProviderKey;
  state: KeyState;
}

export function createRouterState(): RouterState {
  return { keys: new Map(), retired: new Map(), accounts: new Map() };
}

/** A key a provider rejected stays out of the chain for this long. */
export const AUTH_COOLDOWN_MS = 15 * 60_000;
/** A model a provider no longer serves stays out of the chain for this long. */
export const RETIRED_MS = 24 * 60 * 60_000;
/** A provider that failed for reasons other than quota or auth. */
export const FAILURE_COOLDOWN_MS = 30_000;

/**
 * How long a road stays out after a 400 that names a model it does not serve.
 *
 * That refusal is our request shape, not the provider being busy: measured 2026-12-17 against
 * text.pollinations.ai, the same request without an empty `tools` array is a 200 and with it is
 * 400 "Invalid model or alias". It used to be recorded as a provider failure, and a keyless road
 * was written off for six hours: on soak leg 50070073378 one such 400 at 14:00:48 closed the only
 * keyless road for the rest of a 5h46m leg, which made 3 provider calls and answered nothing.
 * A guard of two minutes is enough to keep a retry loop off the provider and short enough that a
 * fixed request is not punished for the rest of the day.
 */
export const REQUEST_SHAPE_COOLDOWN_MS = 2 * 60_000;
/**
 * A provider that accepted the connection and then hung. The attempt cost the
 * Caller the whole ceiling, so the next message must not pay it again.
 */
export const TIMEOUT_COOLDOWN_MS = 60_000;
/** Default when a 429 arrives without retry-after. */
export const QUOTA_COOLDOWN_MS = 60_000;
/**
 * A key whose account has no budget (402) will not recover on its own: the
 * provider wants a paid subscription. Cool it for hours so every request does
 * not pay a round trip to learn the same thing. A 402 whose body names a rate
 * limit is throttling and is cooled for the wait it asks instead, below.
 */
export const BILLING_COOLDOWN_MS = 6 * 60 * 60_000;

/** The fields a state key needs. A provider rebuilt from a stored row has only these. */
export type StateKeyed = Pick<FreeProvider, 'name' | 'model'>;

export function stateKey(provider: StateKeyed, key: ProviderKey): string {
  return `${provider.name}|${provider.model}|${key.id}`;
}

export function retiredKey(provider: StateKeyed): string {
  return `${provider.name}|${provider.model}`;
}

/** True when the provider has what it needs to serve: keys, and any extra env. */
/*
 * A provider whose key is not in the environment is skipped, and it says so once per process.
 *
 * Without the line, a chain that answered on its fourth hop looks the same as a chain that answered
 * on its first, and the owner cannot tell a missing key from a slow provider. Once per process, not
 * once per request: a line repeated on every request is a log nobody reads.
 */
const notedMissingKey = new Set<string>();

function noteMissingKey(provider: FreeProvider): void {
  if (notedMissingKey.has(provider.name)) return;
  notedMissingKey.add(provider.name);
  console.warn(
    `[free-tier] ${provider.name} no key (${provider.keyEnv ?? 'none'} not set), skipped`,
  );
}

/*
 * A model the free plan refuses is skipped and says so once per process, so a chain that answered on
 * Its fourth hop is not mistaken for a slow provider.
 */
const notedBlockedModel = new Set<string>();

function noteBlockedModel(provider: FreeProvider): void {
  if (notedBlockedModel.has(provider.name)) return;
  notedBlockedModel.add(provider.name);
  console.warn(
    `[free-tier] ${provider.name} ${provider.model} is blocked on the free plan, skipped`,
  );
}

export function providerConfigured(provider: FreeProvider): boolean {
  // A development-only provider is off unless the process says it is a development one.
  if (provider.devOnly && process.env.MUTE_DEV_PROVIDERS !== '1') return false;
  if (provider.keyEnv && !providerKey(provider.name, provider.keyEnv)) return false;
  return (provider.needs ?? []).every((name) => Boolean(process.env[name]));
}

/** The keys a provider can use, one per entry in its key variable. */
export function providerKeys(provider: FreeProvider): ProviderKey[] {
  if (!provider.keyEnv) return [{ id: 'keyless' }];
  const raw = providerKey(provider.name, provider.keyEnv) ?? '';
  return raw
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean)
    .map((secret) => ({ id: keyId(secret), secret }));
}

export function keyState(
  state: RouterState,
  provider: StateKeyed,
  key: ProviderKey,
  now: number,
): KeyState {
  const id = stateKey(provider, key);
  let entry = state.keys.get(id);
  if (!entry) {
    entry = {
      minuteStart: now,
      minuteCount: 0,
      dayStart: now,
      dayCount: 0,
      tokenMinuteStart: now,
      tokenMinuteCount: 0,
      tokenDayStart: now,
      tokenDayCount: 0,
      cooldownUntil: 0,
    };
    state.keys.set(id, entry);
  }
  if (now - entry.minuteStart >= 60_000) {
    entry.minuteStart = now;
    entry.minuteCount = 0;
    entry.tokenMinuteStart = now;
    entry.tokenMinuteCount = 0;
  }
  if (now - entry.dayStart >= 86_400_000) {
    entry.dayStart = now;
    entry.dayCount = 0;
    entry.tokenDayStart = now;
    entry.tokenDayCount = 0;
  }
  return entry;
}

/** True when the account behind a provider is out of budget, so every key of it is skipped. */
export function accountCooling(
  state: RouterState,
  provider: StateKeyed,
  now = Date.now(),
): boolean {
  const until = state.accounts.get(retiredKey(provider));
  return until !== undefined && until > now;
}

export function isRetired(state: RouterState, provider: FreeProvider, now = Date.now()): boolean {
  const until = state.retired.get(retiredKey(provider));
  return until !== undefined && until > now;
}

function keyAvailable(provider: FreeProvider, entry: KeyState, now: number): boolean {
  if (entry.cooldownUntil > now) return false;
  if (provider.requestsPerMinute && entry.minuteCount >= provider.requestsPerMinute) return false;
  if (provider.requestsPerDay && entry.dayCount >= provider.requestsPerDay) return false;
  if (provider.tokensPerMinute && entry.tokenMinuteCount >= provider.tokensPerMinute) return false;
  if (provider.tokensPerDay && entry.tokenDayCount >= provider.tokensPerDay) return false;
  return true;
}

/**
 * First provider in chain order that is configured, not retired and inside its
 * quota estimates, then the first of that provider's keys that is available.
 * A key in cooldown never takes its provider's other keys with it.
 */
export interface PickOptions {
  /** Include providers marked `optIn`. Off by default: they may train on content. */
  allowOptIn?: boolean;
  /**
   * Whether the request carries the owner's project code, files or content. Safe by
   * default: a call that says nothing counts as owner content, so a missed detection
   * narrows the route instead of leaking. Only an explicit `false` widens it to the
   * full order, and nothing infers it from message text.
   */
  ownerContent?: boolean;
}

/**
 * Whether this request can fit this provider at all, before it is sent. The
 * router already stops a provider whose minute is spent; this stops one whose
 * ceiling the request alone is bigger than, which no amount of waiting fixes
 * and which the provider answers with a 413. Returns the reason it does not
 * fit, or undefined when it fits or the provider publishes no limit.
 */
export function requestFit(
  provider: FreeProvider,
  size: { tokens: number; chars: number; unreadable?: string },
): string | undefined {
  /*
   * A size the counter could not read is not a size of zero: zero fits every road, which would send
   * a request nobody measured to the road that can take the least. It is reported as not fitting,
   * and the reason says the reading failed rather than that the request is too big.
   */
  if (size.unreadable) return `the request's size could not be read (${size.unreadable})`;
  if (provider.requestChars && size.chars > provider.requestChars)
    return `request is ${size.chars} characters, ${provider.name} takes ${provider.requestChars}`;
  if (provider.tokensPerMinute && size.tokens > provider.tokensPerMinute)
    return `request is about ${size.tokens} tokens, ${provider.name} allows ${provider.tokensPerMinute} per minute`;
  if (provider.tokensPerDay && size.tokens > provider.tokensPerDay)
    return `request is about ${size.tokens} tokens, ${provider.name} allows ${provider.tokensPerDay} per day`;
  return undefined;
}

/**
 * The roads that refused this request on its length alone, which is the only one of the three fit
 * reasons a size sentence may name. A request every road refused on a token budget is not a request
 * that is too long, and telling its author "the free road takes 27 characters" would state a cause
 * that did not fire. One filter, used by the sentence in the gateway and by the mixed case in the
 * router, so the two cannot drift into disagreeing about what too big means.
 */
export function sizeRefused(
  chain: readonly FreeProvider[],
  size: { chars: number },
): FreeProvider[] {
  return chain.filter((provider) => provider.requestChars && size.chars > provider.requestChars);
}

/**
 * What a request asks a road to carry, in the two quantities the two kinds of ceiling describe.
 *
 * `chars` is the message text, because that is what every `requestChars` was measured on: the
 * smallest body this endpoint can accept is 62 characters with the message "hi" while the keyless
 * road's ceiling is 27, and comparing the envelope to that number refused every request for a size
 * no road had refused.
 *
 * `tokens` is everything the road is handed, tools included, because a token budget is about what
 * the road processes and the tools are part of what it processes. A tools array invisible to the
 * estimate is a request that fits a day ceiling it cannot actually fit.
 *
 * `unreadable` is set when the shape cannot be read at all. A size nobody could read is not a size
 * of zero: zero fits every road, and a gate that cannot see must not report that it saw nothing.
 */
export type RequestSize = {
  chars: number;
  tokens: number;
  unreadable?: string;
};

export function requestSize(body: unknown): RequestSize {
  const text = carriedText(body);
  if (typeof text !== 'string') return { chars: 0, tokens: 0, unreadable: text.reason };
  const tools = toolChars(body);
  /* The ratio used to be characters divided by four, which is the Latin rate. Arabic reads at about
     3.4 characters per token and Arabic with tashkeel at 1.5, so an Arabic request was measured
     cheaper than it is, admitted to a road, and refused by the provider instead - on the 8,000
     token-per-minute roads, which are the tightest in the product. The estimator the pre-flight
     checks already use carries a per-script prior and needs no model name, so the router reads it
     here rather than keeping a second ratio of its own. Tools are JSON, which is the Latin class,
     and they are counted with the text because a token budget is about what the road processes. */
  const counts = countCharacters(text);
  counts.latin += tools;
  return { chars: text.length, tokens: tokensFor(counts, priorRates) };
}

/** The message text a road is handed, or why this shape could not be read. */
function carriedText(body: unknown): string | { reason: string } {
  if (typeof body !== 'object' || body === null) return { reason: 'the request is not an object' };
  const messages = (body as { messages?: unknown }).messages;
  if (!Array.isArray(messages)) return { reason: 'the request carries no messages to read' };
  let text = '';
  for (const message of messages) {
    const content = (message as { content?: unknown } | null)?.content;
    // An assistant turn that only calls tools has no content, and that is readable: it carries none.
    if (content === undefined || content === null) continue;
    if (typeof content === 'string') {
      text += content;
      continue;
    }
    if (!Array.isArray(content)) return { reason: 'a message carries something that is not text' };
    for (const part of content) {
      const piece = part as { type?: unknown; text?: unknown } | null;
      if (piece && piece.type === 'text' && typeof piece.text === 'string') {
        text += piece.text;
        continue;
      }
      // An image or a file is not characters, and guessing a size for it is the defect this is for.
      return { reason: 'a message carries a part that is not text' };
    }
  }
  return text;
}

/** The characters a tools array is sent as, since the road is handed the whole array. */
function toolChars(body: unknown): number {
  const tools = (body as { tools?: unknown }).tools;
  if (tools === undefined || tools === null) return 0;
  try {
    return JSON.stringify(tools)?.length ?? 0;
  } catch {
    return 0;
  }
}

export function pickRoute(
  chain: readonly FreeProvider[],
  state: RouterState,
  now = Date.now(),
  options: PickOptions = {},
): Route | undefined {
  for (const provider of chain) {
    if (!providerConfigured(provider)) {
      noteMissingKey(provider);
      continue;
    }
    if (freePlanBlocked(provider.model)) {
      noteBlockedModel(provider);
      continue;
    }
    if (isRetired(state, provider, now)) continue;
    if (accountCooling(state, provider, now)) continue;
    for (const key of providerKeys(provider)) {
      const entry = keyState(state, provider, key, now);
      if (!keyAvailable(provider, entry, now)) continue;
      return { provider, key, state: entry };
    }
  }
  return undefined;
}

/** True when the provider has a key that is not in cooldown, ignoring quota. */
export function hasUsableKey(
  provider: FreeProvider,
  state: RouterState,
  now = Date.now(),
): boolean {
  if (accountCooling(state, provider, now)) return false;
  return providerKeys(provider).some(
    (key) => keyState(state, provider, key, now).cooldownUntil <= now,
  );
}

export interface Outcome {
  ok: boolean;
  status: number;
  /** Milliseconds the provider asked us to wait (retry-after), when given. */
  retryAfterMs?: number;
  /** Response body or error text, used only to recognise a retired model. */
  detail?: string;
  /** True when the attempt was abandoned at the ceiling instead of answering. */
  timedOut?: boolean;
  /** True when the stream carried reasoning and no answer at all. */
  emptyStream?: boolean;
  /** True when that reasoning was the reason: the model thought and never wrote, rather than a dead road. */
  reasoningOnly?: boolean;
  /** True when the provider was called with a key, so its quota resets on its own clock. */
  keyed?: boolean;
  /** When the attempt ended, so a daily cap can be turned into a wait. */
  now?: number;
}

const RETIRED_MODEL =
  /model_not_found|model not found|no such model|does not exist|end_of_life|end of life|decommissioned|has been retired|deprecated model/i;

/** True when a failure means the model id itself is gone, not that the call failed. */
export function isRetiredModel(outcome: Outcome): boolean {
  if (outcome.status === 404) return true;
  return RETIRED_MODEL.test(outcome.detail ?? '');
}

export function retireModel(
  state: RouterState,
  provider: FreeProvider,
  now = Date.now(),
  ms = RETIRED_MS,
) {
  state.retired.set(retiredKey(provider), now + ms);
}

/** Body codes that mean throttling rather than an account without budget. */
const RATE_LIMIT_BODY = /free_limit|rate[_-]?limit|too many requests|throttl/i;
/** Body codes that mean the account itself has no budget, whatever the status. */
const BILLING_BODY =
  /insufficient[_-]?(credit|quota|balance|funds)|no credit|payment required|billing/i;

/** The wait a provider names inside its body: "Retry after 40s", "retry in 2 minutes". */
function bodyWaitMs(detail: string): number | undefined {
  const match = /retry(?:\s+after|\s+in)?\s+(\d+)\s*(s\b|sec|second|m\b|min|minute)?/i.exec(detail);
  if (!match) return undefined;
  const value = Number(match[1]);
  if (!Number.isFinite(value) || value <= 0) return undefined;
  const unit = (match[2] ?? 's').toLowerCase();
  return unit.startsWith('m') ? value * 60_000 : value * 1_000;
}

/**
 * How long a 402 should cool the key, or undefined when the 402 is about money.
 * A body that names missing credit stays a billing failure even if it also asks to retry,
 * And a 402 with nothing to read stays a billing failure as the conservative default.
 */
function rateLimitWait(
  outcome: Outcome,
  now: number,
): { ms: number; reported: boolean } | undefined {
  const detail = outcome.detail ?? '';
  if (BILLING_BODY.test(detail)) return undefined;
  // A wait the provider named, in its body or its retry-after, is the only one a sentence may
  // quote back to the owner; the defaults below are ours and are marked as such.
  const named = bodyWaitMs(detail) ?? outcome.retryAfterMs;
  if (RATE_LIMIT_BODY.test(detail))
    return {
      ms:
        named ??
        // A keyless provider's daily cap does not clear in a minute: waiting a minute means
        // Retrying a door that opens at midnight UTC, once per turn, all day.
        (!outcome.keyed ? nextUtcMidnight(now) - now : QUOTA_COOLDOWN_MS),
      reported: named !== undefined,
    };
  return named === undefined ? undefined : { ms: named, reported: true };
}

/** The next midnight UTC, in milliseconds, which is when a keyless daily cap resets. */
export function nextUtcMidnight(now: number): number {
  const date = new Date(now);
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() + 1);
}

/**
 * Record one attempt for one key.
 * A 429 is a quota event, not a failure: the key cools down for the window the
 * provider names and the rest of its provider stays usable.
 */
export function recordOutcome(
  state: RouterState,
  route: Route,
  outcome: Outcome,
  now = Date.now(),
) {
  const entry = keyState(state, route.provider, route.key, now);
  if (outcome.ok) {
    entry.minuteCount++;
    entry.dayCount++;
    entry.cooldownUntil = 0;
    entry.reportedUntil = undefined;
    state.accounts.delete(retiredKey(route.provider));
    entry.lastStatus = outcome.status;
    entry.lastReason = undefined;
    return;
  }
  entry.lastStatus = outcome.status;
  if (isRetiredModel(outcome)) {
    entry.lastReason = 'retired';
    retireModel(state, route.provider, now);
    return;
  }
  if (outcome.status === 429) {
    entry.lastReason = 'quota';
    entry.minuteCount = route.provider.requestsPerMinute ?? Number.MAX_SAFE_INTEGER;
    entry.cooldownUntil = now + (outcome.retryAfterMs ?? QUOTA_COOLDOWN_MS);
    entry.reportedUntil =
      outcome.retryAfterMs !== undefined && outcome.retryAfterMs > 0
        ? now + outcome.retryAfterMs
        : undefined;
    return;
  }
  if (outcome.status === 402) {
    const wait = rateLimitWait({ ...outcome, keyed: Boolean(route.provider.keyEnv) }, now);
    if (wait !== undefined) {
      // A provider that answers 402 while throttling is not asking for money: Pollinations
      // Answers `FREE_LIMIT ... Retry after 40s` with 402. Cool the key for the wait it names
      // Instead of retiring a working provider for six hours.
      entry.lastReason = 'quota';
      entry.cooldownUntil = now + wait.ms;
      entry.reportedUntil = wait.reported ? now + wait.ms : undefined;
      return;
    }
    entry.lastReason = 'billing';
    entry.cooldownUntil = now + BILLING_COOLDOWN_MS;
    // An account without budget is out for every key it owns, so the rest of its keys
    // Are skipped instead of each paying a round trip to learn the same 402.
    state.accounts.set(retiredKey(route.provider), now + BILLING_COOLDOWN_MS);
    return;
  }
  // A provider that dropped its own model name is out for half an hour, not for the thirty
  // Seconds a server error gets: coming back to it inside that window is how one bad alias costs
  // Every turn of the afternoon.
  if (isInvalidModelFailure(outcome.status, outcome.detail)) {
    entry.lastReason = 'request-shape';
    // A 400 that names a model is a fact about the request we sent, not about the provider's
    // Health: the road answered 200 two seconds earlier. Recording it as provider downtime is
    // What let one bad field close the free tier for a whole day.
    entry.cooldownUntil = now + REQUEST_SHAPE_COOLDOWN_MS;
    return;
  }
  if (outcome.status === 401 || outcome.status === 403) {
    entry.lastReason = 'auth';
    entry.cooldownUntil = now + AUTH_COOLDOWN_MS;
    return;
  }
  if (outcome.emptyStream) {
    // Reasoning tokens and no answer: the owner waited and read nothing, so it is a failure
    // With the same cooling window as one, and the chain moves instead of spending its one call.
    // The label says which it was: a road that thought is not a road that is down.
    entry.lastReason = outcome.reasoningOnly ? 'reasoning-only' : 'empty';
    entry.cooldownUntil = now + FAILURE_COOLDOWN_MS;
    return;
  }
  if (outcome.timedOut) {
    entry.lastReason = 'network';
    entry.cooldownUntil = now + TIMEOUT_COOLDOWN_MS;
    return;
  }
  // A provider that names how long to wait is taken at its word for a server or network failure, not
  // Only for a 429 or a 402: measured 2026-12-14, pollinations answered 503 with a wait, the key
  // Cooled for the default instead, and the next attempt asked it again inside the window it had
  // Just named. Auth, billing and a retired model keep their own windows: a wait does not repair a
  // Key, and the 402 path above has rules of its own that a named wait must not pre-empt.
  if (outcome.retryAfterMs !== undefined && outcome.retryAfterMs > 0) {
    entry.lastReason = outcome.status === 0 ? 'network' : 'server';
    entry.cooldownUntil = now + outcome.retryAfterMs;
    entry.reportedUntil = now + outcome.retryAfterMs;
    return;
  }
  entry.lastReason = outcome.status === 0 ? 'network' : 'server';
  entry.cooldownUntil = now + FAILURE_COOLDOWN_MS;
  entry.reportedUntil = undefined;
}

/**
 * The earliest moment a provider said it would be back, among the roads that are cooling now, or
 * undefined when every window in force is one of our own defaults. A sentence that offers a wait
 * may only offer one the provider actually named.
 */
export function soonestReported(
  chain: readonly FreeProvider[],
  state: RouterState,
  now = Date.now(),
): number | undefined {
  let soonest: number | undefined;
  for (const provider of chain) {
    for (const key of providerKeys(provider)) {
      const until = keyState(state, provider, key, now).reportedUntil ?? 0;
      if (until > now && (soonest === undefined || until < soonest)) soonest = until;
    }
  }
  return soonest;
}

/** Record the tokens one served request used, for tpm/tpd limits. */
export function recordTokens(state: RouterState, route: Route, tokens: number, now = Date.now()) {
  if (!Number.isFinite(tokens) || tokens <= 0) return;
  const entry = keyState(state, route.provider, route.key, now);
  entry.tokenMinuteCount += tokens;
  entry.tokenDayCount += tokens;
}

/** Mark a local provider reachable or not until the next probe. */
export function setLocalAvailable(
  state: RouterState,
  provider: FreeProvider,
  available: boolean,
  now = Date.now(),
) {
  for (const key of providerKeys(provider)) {
    const entry = keyState(state, provider, key, now);
    entry.cooldownUntil = available ? 0 : now + 5 * 60_000;
  }
}

/** True when a failed call is worth retrying on the next key or provider. */
/**
 * A provider rejecting its own model name: an alias it published and then dropped, or a resolver
 * That answers one moment and refuses the next.
 *
 * Measured 2026-12-15 on the keyless path: the same alias answered 200 in 252 ms at 07:06 and
 * Was refused with `400 Invalid model or alias` at 07:20 and 07:21. A 400 is normally the caller's
 * Fault and must not fail over, but this one is the provider's, and a turn that ends on it while
 * Another road could answer is a routing failure wearing the caller's name.
 */
export function isInvalidModelFailure(status: number, detail: string | undefined) {
  if (status !== 400 || !detail) return false;
  return /invalid model or alias|isn't on the classic api|model[ _-]?not[ _-]?found/i.test(detail);
}

export function isFailoverStatus(status: number) {
  // A status of 0 is a network error or timeout, and 401 or 403 a rejected key.
  // A 402 is an account with no API budget, a 404 a model the provider dropped.
  // A 429 is a spent quota, and a 5xx a provider-side failure. A 400 stays with
  // The caller, because the request itself is wrong and the next provider would
  // Reject it too.
  return (
    status === 0 ||
    status === 401 ||
    status === 402 ||
    status === 403 ||
    status === 404 ||
    status === 429 ||
    status >= 500
  );
}

export interface KeyReport {
  keyId: string;
  cooldownUntil?: string;
  lastStatus?: number;
  lastReason?: FailureReason;
  usedLastMinute: number;
  usedToday: number;
  tokensLastMinute: number;
  tokensToday: number;
}

export interface ProviderReport {
  name: string;
  model: string;
  configured: boolean;
  keyless: boolean;
  local: boolean;
  retiredUntil?: string;
  keys: KeyReport[];
}

/** Internal diagnostics for /v1/free-tier/status. Never returned to a customer. */
export function describeChain(
  chain: readonly FreeProvider[],
  state: RouterState,
  now = Date.now(),
): ProviderReport[] {
  return chain.map((provider) => {
    const retiredUntil = state.retired.get(retiredKey(provider));
    return {
      name: provider.name,
      model: provider.model,
      configured: providerConfigured(provider),
      keyless: !provider.keyEnv,
      local: provider.local === true,
      retiredUntil:
        retiredUntil && retiredUntil > now ? new Date(retiredUntil).toISOString() : undefined,
      keys: providerKeys(provider).map((key) => {
        const entry = keyState(state, provider, key, now);
        return {
          keyId: key.id,
          cooldownUntil:
            entry.cooldownUntil > now ? new Date(entry.cooldownUntil).toISOString() : undefined,
          lastStatus: entry.lastStatus,
          lastReason: entry.lastReason,
          usedLastMinute: entry.minuteCount,
          usedToday: entry.dayCount,
          tokensLastMinute: entry.tokenMinuteCount,
          tokensToday: entry.tokenDayCount,
        };
      }),
    };
  });
}
