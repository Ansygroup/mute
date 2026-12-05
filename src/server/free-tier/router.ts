// Routing core for the free-tier gateway.
// Ordered provider chain with per-provider quota counters and cooldowns.
// Keys are read from environment variables by name only; values never enter this module.

export interface FreeProvider {
  name: string;
  baseUrl: string;
  model: string;
  /** Environment variable holding the API key; keyless when absent. */
  keyEnv?: string;
  /** Other environment variables the provider cannot be called without. */
  needs?: readonly string[];
  /** Documented quota estimates (labeled, refined by observed 429s). */
  requestsPerMinute?: number;
  requestsPerDay?: number;
  /** True for a local endpoint (e.g. ollama) that may be absent. */
  local?: boolean;
}

export interface ProviderState {
  minuteStart: number;
  minuteCount: number;
  dayStart: number;
  dayCount: number;
  cooldownUntil: number;
  unavailableUntil: number;
  /** HTTP status of the last failed attempt, reported by the status endpoint. */
  lastStatus?: number;
  /** When the provider's key was last rejected (401/403). */
  authRejectedAt?: number;
}

/** How long a provider whose key was rejected stays out of the chain. */
export const AUTH_COOLDOWN_MS = 15 * 60_000;

export type RouterState = Map<string, ProviderState>;

export function createRouterState(): RouterState {
  return new Map();
}

function stateFor(state: RouterState, name: string, now: number): ProviderState {
  let entry = state.get(name);
  if (!entry) {
    entry = {
      minuteStart: now,
      minuteCount: 0,
      dayStart: now,
      dayCount: 0,
      cooldownUntil: 0,
      unavailableUntil: 0,
    };
    state.set(name, entry);
  }
  if (now - entry.minuteStart >= 60_000) {
    entry.minuteStart = now;
    entry.minuteCount = 0;
  }
  if (now - entry.dayStart >= 86_400_000) {
    entry.dayStart = now;
    entry.dayCount = 0;
  }
  return entry;
}

/** True when the provider has what it needs to serve: a key when it needs one. */
export function providerConfigured(provider: FreeProvider): boolean {
  if (provider.keyEnv && !process.env[provider.keyEnv]) return false;
  return (provider.needs ?? []).every((name) => Boolean(process.env[name]));
}

/**
 * First provider in chain order that is configured, not cooling down, not
 * marked unavailable and inside its quota estimates. Local providers are
 * skipped while their last availability probe failed.
 */
export function pickProvider(
  chain: readonly FreeProvider[],
  state: RouterState,
  now = Date.now(),
): FreeProvider | undefined {
  for (const provider of chain) {
    if (!providerConfigured(provider)) continue;
    const entry = stateFor(state, provider.name, now);
    if (entry.cooldownUntil > now || entry.unavailableUntil > now) continue;
    if (provider.requestsPerMinute && entry.minuteCount >= provider.requestsPerMinute) continue;
    if (provider.requestsPerDay && entry.dayCount >= provider.requestsPerDay) continue;
    return provider;
  }
  return undefined;
}

export interface Outcome {
  ok: boolean;
  status: number;
  /** Milliseconds the provider asked us to wait (retry-after), when given. */
  retryAfterMs?: number;
}

export function recordOutcome(
  state: RouterState,
  provider: FreeProvider,
  outcome: Outcome,
  now = Date.now(),
) {
  const entry = stateFor(state, provider.name, now);
  if (outcome.ok) {
    entry.minuteCount++;
    entry.dayCount++;
    entry.cooldownUntil = 0;
    entry.lastStatus = outcome.status;
    entry.authRejectedAt = undefined;
    return;
  }
  entry.lastStatus = outcome.status;
  if (outcome.status === 401 || outcome.status === 403) {
    // A rejected key is not retried on every request: the provider leaves the
    // chain for a fixed window, and the request moves to the next provider.
    entry.authRejectedAt = now;
    entry.cooldownUntil = now + AUTH_COOLDOWN_MS;
    return;
  }
  if (outcome.status === 429) {
    // A 429 means the real quota is tighter than the estimate.
    // The minute counter pins to the ceiling, so the provider is skipped until the cooldown ends.
    // The day counter stays honest: a short retry-after must not cost the provider its whole day.
    entry.minuteCount = provider.requestsPerMinute ?? Number.MAX_SAFE_INTEGER;
    entry.cooldownUntil = now + (outcome.retryAfterMs ?? 60_000);
  } else {
    entry.cooldownUntil = now + 30_000;
  }
}

/** Mark a local provider as reachable or not until the next probe. */
export function setLocalAvailable(
  state: RouterState,
  provider: FreeProvider,
  available: boolean,
  now = Date.now(),
) {
  const entry = stateFor(state, provider.name, now);
  entry.unavailableUntil = available ? 0 : now + 5 * 60_000;
}

/** True when a failed call is worth retrying on the next provider. */
export function isFailoverStatus(status: number) {
  // 0 is a network error or timeout; 401/403 a rejected or unentitled key;
  // 429 a spent quota; 5xx a provider-side failure. A 400 stays with the caller:
  // the request itself is wrong and the next provider would reject it too.
  return status === 0 || status === 401 || status === 403 || status === 429 || status >= 500;
}
